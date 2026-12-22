import { createHash, randomBytes } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import { NotificationType } from "~/generated/prisma/enums";
import { enqueueAccountMail, publicUrl, sendInviteEmail } from "~/domains/auth/account-mail.server";
import {
  effectiveSignupPolicy,
  emailDomainAllowed,
  getSignupPolicy,
  newAccountRole,
} from "~/domains/auth/signup-policy.server";
import {
  accessRequestSchema,
  type AccessRequestInput,
} from "~/domains/auth/access-requests.schema";
import { findInviteClash, insertInvite } from "~/domains/auth/users.queries.server";
import {
  createNotificationInTx,
  markEntityNotificationsRead,
} from "~/domains/notifications/notifications.mutations.server";
import { queueNotificationEmails } from "~/domains/notifications/notification-email.server";
import { txWithAudit, type AuditActor } from "~/lib/audit.server";
import { db, type Tx } from "~/lib/db.server";
import { NotFoundError, ValidationError } from "~/lib/errors.server";
import { clientIpFromHeaders, createLoginThrottle } from "~/lib/login-throttle.server";
import { emitChange } from "~/lib/realtime/emit.server";
import { resolveLocale } from "~/i18n/locale.server";
import { tr } from "~/i18n/request-locale.server";

const VERIFY_TTL_MS = 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const requestThrottle = createLoginThrottle({ maxEmailFailures: 3, maxIpFailures: 10 });

function tokenHash(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function linkHash(token: string) {
  return /^[0-9a-f]{48}$/.test(token) ? tokenHash(token) : null;
}

const waiting = { verifiedAt: { not: null }, approvedAt: null, declinedAt: null };

/**
 * Records a request and mails a confirmation link. The answer is the same whether
 * or not the address already has an account, an invitation or a request, so the
 * form can't be used to find out who is registered.
 */
export async function requestAccess(input: AccessRequestInput, request: Request) {
  const policy = await effectiveSignupPolicy();
  if (policy.mode !== "request") throw new NotFoundError(tr("signup.err.closed"));
  input = accessRequestSchema.parse(input);
  const email = input.email;
  if (!emailDomainAllowed(policy, email)) {
    throw new ValidationError({ email: [tr("signup.err.domain")] });
  }
  const ip = clientIpFromHeaders(request.headers);
  if (!requestThrottle.begin({ email, ip }).allowed) {
    throw new ValidationError({}, [tr("signup.err.tooMany")]);
  }
  const start = Date.now();
  try {
    const token = await txWithAudit({ name: input.name, email }, async (tx, audit) => {
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${email}, 0))`;
      if (await addressTaken(tx, email)) return null;
      await tx.accessRequest.deleteMany({
        where: { email: { equals: email, mode: "insensitive" }, verifiedAt: null },
      });
      const token = randomBytes(24).toString("hex");
      const row = await tx.accessRequest.create({
        data: {
          email,
          name: input.name.trim(),
          note: input.note?.trim() || null,
          tokenHash: tokenHash(token),
          expiresAt: new Date(Date.now() + VERIFY_TTL_MS),
        },
      });
      await audit({
        action: "AccessRequested",
        entityType: "accessRequest",
        entityId: row.id,
        data: { email, name: row.name },
      });
      return token;
    });
    if (token) {
      const link = publicUrl(`/request-access/verify/${token}`);
      if (link) {
        await enqueueAccountMail(
          "access-request",
          email,
          { subject: "signup.mail.verifySubject", text: "signup.mail.verifyText" },
          { link },
          resolveLocale(request),
          new Date(Date.now() + VERIFY_TTL_MS),
        );
      }
    }
  } finally {
    await setTimeout(Math.max(0, 400 - (Date.now() - start)));
  }
}

async function addressTaken(tx: Tx, email: string) {
  if ((await findInviteClash(tx, email, "")) === "email") return true;
  const open = await tx.invitation.count({
    where: { email: { equals: email, mode: "insensitive" }, acceptedAt: null, revokedAt: null },
  });
  if (open > 0) return true;
  const queued = await tx.accessRequest.count({
    where: { email: { equals: email, mode: "insensitive" }, ...waiting },
  });
  return queued > 0;
}

/**
 * Whether this link has already done its job. The hash stays after confirmation
 * for this, so only someone holding the mailed token learns anything.
 */
export async function isAccessRequestConfirmed(token: string) {
  const hash = linkHash(token);
  if (!hash) return false;
  return (
    (await db.accessRequest.count({ where: { tokenHash: hash, verifiedAt: { not: null } } })) > 0
  );
}

/** Confirms the address behind a request and puts it in the approval queue. */
export async function verifyAccessRequest(token: string) {
  const hash = linkHash(token);
  const row = hash ? await db.accessRequest.findUnique({ where: { tokenHash: hash } }) : null;
  if (!row || row.verifiedAt || row.expiresAt <= new Date()) {
    throw new NotFoundError(tr("signup.err.linkInvalid"));
  }
  const notifications = await txWithAudit(
    { name: row.name, email: row.email },
    async (tx, audit) => {
      const updated = await tx.accessRequest.updateMany({
        where: { id: row.id, tokenHash: hash, verifiedAt: null },
        data: { verifiedAt: new Date() },
      });
      if (updated.count === 0) throw new NotFoundError(tr("signup.err.linkInvalid"));
      await audit({
        action: "AccessRequestVerified",
        entityType: "accessRequest",
        entityId: row.id,
        data: { email: row.email },
      });
      const admins = await tx.user.findMany({
        where: { role: "ADMIN", isActive: true },
        select: { id: true },
      });
      const created = [];
      for (const admin of admins) {
        created.push(
          await createNotificationInTx(tx, {
            userId: admin.id,
            type: NotificationType.ACCESS_REQUESTED,
            entityType: "accessRequest",
            entityId: row.id,
            data: { title: row.name, email: row.email },
          }),
        );
      }
      await queueNotificationEmails(tx, created);
      return created;
    },
  );
  for (const n of notifications) {
    await emitChange({ entityType: "notification", id: n.id, op: "created" });
  }
}

export async function listAccessRequests(page: { offset?: number; limit?: number } = {}) {
  return db.accessRequest.findMany({
    where: waiting,
    orderBy: [{ verifiedAt: "asc" }, { id: "asc" }],
    skip: page.offset,
    take: page.limit,
    select: { id: true, email: true, name: true, note: true, verifiedAt: true },
  });
}

export async function countAccessRequests() {
  return db.accessRequest.count({ where: waiting });
}

/** Up to six letters from the name, extended until no account holds them. */
async function freeInitials(tx: Tx, name: string, email: string) {
  const letters = (text: string) => text.toUpperCase().replace(/[^A-ZÄÖÜ]/g, "");
  const words = name.split(/\s+/).map(letters).filter(Boolean);
  let base = words.length > 1 ? words[0]![0]! + words.at(-1)![0]! : (words[0] ?? "").slice(0, 2);
  if (base.length < 2) base = (base + letters(email.split("@")[0]!) + "XX").slice(0, 2);
  const pool = letters(name) + "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const candidates = [base, ...[...pool].map((c) => base + c)];
  for (const second of pool) candidates.push(...[...pool].map((c) => base + second + c));
  for (const candidate of candidates) {
    const held = await tx.user.count({ where: { initials: candidate } });
    const invited = await tx.invitation.count({
      where: { initials: candidate, acceptedAt: null, revokedAt: null },
    });
    if (held === 0 && invited === 0) return candidate;
  }
  throw new ValidationError({}, [tr("signup.err.initials")]);
}

/**
 * Approval issues an ordinary invitation with the policy's role and mails its link,
 * so the person sets a password the same way an invited person does.
 */
export async function decideAccessRequest(
  id: string,
  decision: "approve" | "decline",
  actor: AuditActor,
  request: Request,
) {
  const policy = await getSignupPolicy();
  const result = await txWithAudit(actor, async (tx, audit) => {
    await tx.$queryRaw`SELECT id FROM "AccessRequest" WHERE id = ${id} FOR UPDATE`;
    const row = await tx.accessRequest.findUnique({ where: { id } });
    if (!row) throw new NotFoundError(tr("signup.err.notFound"));
    if (!row.verifiedAt || row.approvedAt || row.declinedAt) {
      throw new ValidationError({}, [tr("signup.err.decided")]);
    }
    const decider = actor.id
      ? await tx.user.findUnique({
          where: { id: actor.id },
          select: { id: true, role: true, isActive: true },
        })
      : null;
    if (decider?.role !== "ADMIN" || !decider.isActive) {
      throw new ValidationError({}, [tr("signup.err.adminOnly")]);
    }
    const decidedById = decider.id;
    if (decision === "decline") {
      await tx.accessRequest.update({
        where: { id },
        data: { declinedAt: new Date(), decidedById },
      });
      await audit({
        action: "AccessRequestDeclined",
        entityType: "accessRequest",
        entityId: id,
        data: { email: row.email },
      });
      return null;
    }
    const role = newAccountRole(policy);
    const initials = await freeInitials(tx, row.name, row.email);
    const token = await insertInvite(
      tx,
      audit,
      { email: row.email, name: row.name, initials, role },
      actor,
    );
    const invitation = await tx.invitation.findFirstOrThrow({
      where: { email: row.email, acceptedAt: null, revokedAt: null },
      select: { id: true, expiresAt: true },
    });
    await tx.accessRequest.update({
      where: { id },
      data: { approvedAt: new Date(), decidedById, invitationId: invitation.id },
    });
    await audit({
      action: "AccessRequestApproved",
      entityType: "accessRequest",
      entityId: id,
      data: { email: row.email, role, invitationId: invitation.id },
    });
    return { token, email: row.email, expiresAt: invitation.expiresAt };
  });
  const mailed = result ? await sendInviteEmail({ ...result, request }) : false;
  await markEntityNotificationsRead(NotificationType.ACCESS_REQUESTED, id).catch(() => undefined);
  return result ? { decision: "approved" as const, mailed } : { decision: "declined" as const };
}

/** Unconfirmed requests go when their link expires; decided ones 90 days after the decision. */
export async function pruneAccessRequests(now: Date) {
  const cutoff = new Date(now.getTime() - 90 * DAY_MS);
  const result = await db.accessRequest.deleteMany({
    where: {
      OR: [
        { verifiedAt: null, expiresAt: { lte: now } },
        { approvedAt: { lte: cutoff } },
        { declinedAt: { lte: cutoff } },
      ],
    },
  });
  return result.count;
}
