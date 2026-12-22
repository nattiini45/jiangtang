import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "~/lib/db.server";
import { getJobQueue, startJobQueue, stopJobQueue } from "~/lib/jobs.server";
import { openSecret } from "~/lib/settings.server";
import { t } from "~/i18n";
import {
  countAccessRequests,
  decideAccessRequest,
  isAccessRequestConfirmed,
  listAccessRequests,
  pruneAccessRequests,
  requestAccess,
  verifyAccessRequest,
} from "~/domains/auth/access-requests.server";
import { acceptInvite, createInvite, resolveInvite } from "~/domains/auth/users.queries.server";
import {
  getSignupPolicy,
  saveSignupPolicy,
  signupPolicySetting,
} from "~/domains/auth/signup-policy.server";
import {
  MAIL_QUEUE,
  readMailSettings,
  registerMailWorker,
  saveSmtp,
} from "~/domains/mail/mail.server";

vi.hoisted(() => {
  vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3100");
  vi.stubEnv("BETTER_AUTH_SECRET", "synthetic-access-request-secret-not-for-production");
});

const run = crypto.randomUUID().slice(0, 8);
const domain = `ar-${run}.example.test`;
const address = (id: string) => `${id}-${run}@${domain}`;
const actor = { name: "Synthetic administrator" };
let ip = 0;
const request = () =>
  new Request("http://localhost:3100/request-access", {
    method: "POST",
    headers: { "Accept-Language": "en", "X-Forwarded-For": `198.51.100.${++ip % 250}` },
  });
let adminId = "";

async function mailedToken(recipient: string) {
  const row = await db.mailDelivery.findFirstOrThrow({
    where: { kind: "access-request", recipient },
    orderBy: { createdAt: "desc" },
  });
  const message = JSON.parse(openSecret(`mail:${row.id}`, row.payload!)) as { text: string };
  return message.text.match(/\/request-access\/verify\/([0-9a-f]+)/)![1]!;
}

beforeAll(async () => {
  await startJobQueue();
  await registerMailWorker();
  await getJobQueue()!.offWork(MAIL_QUEUE, { wait: true });
  await saveSmtp(actor, {
    host: "mail.example.test",
    port: 587,
    tls: "starttls",
    from: "sender@example.test",
    username: "",
    password: "",
    enabled: true,
    clearPassword: false,
  });
  const { config } = await readMailSettings();
  await db.mailDelivery.create({
    data: {
      kind: "test",
      recipient: address("smtp-test"),
      revision: config!.revision,
      status: "sent",
      expiresAt: new Date(Date.now() + 86400_000),
      finishedAt: new Date(),
    },
  });
  const admin = await db.user.create({
    data: { email: address("admin"), name: "Synthetic Admin", role: "ADMIN", initials: "ZQA" },
  });
  adminId = admin.id;
});

afterAll(async () => {
  try {
    const users = { email: { endsWith: `@${domain}` } };
    await db.account.deleteMany({ where: { user: users } });
    await db.user.deleteMany({ where: users });
    await db.invitation.deleteMany({ where: users });
    await db.accessRequest.deleteMany({ where: users });
    await db.mailDelivery.deleteMany({ where: { recipient: { endsWith: `@${domain}` } } });
    await db.setting.deleteMany({ where: { key: { in: ["smtp", signupPolicySetting.key] } } });
    await getJobQueue()?.deleteAllJobs(MAIL_QUEUE);
  } finally {
    await stopJobQueue();
    vi.unstubAllEnvs();
  }
});

describe("sign-up policy", () => {
  it("defaults to invite only and validates the combination of switches", async () => {
    expect(await getSignupPolicy()).toEqual({
      mode: "invite",
      domains: [],
      defaultRole: "MEMBER",
      neverAdmin: false,
    });
    await expect(
      requestAccess({ name: "A", email: address("closed") }, request()),
    ).rejects.toThrow();
    await expect(
      saveSignupPolicy(actor, {
        mode: "request",
        domains: [],
        defaultRole: "MEMBER",
        neverAdmin: false,
      }),
    ).rejects.toMatchObject({ fieldErrors: { domains: expect.any(Array) } });
    await expect(
      saveSignupPolicy(actor, {
        mode: "invite",
        domains: [],
        defaultRole: "ADMIN",
        neverAdmin: true,
      }),
    ).rejects.toMatchObject({ fieldErrors: { defaultRole: expect.any(Array) } });
  });

  it("refuses request access while e-mail isn't working", async () => {
    vi.stubEnv("BETTER_AUTH_URL", "");
    try {
      await expect(
        saveSignupPolicy(actor, {
          mode: "request",
          domains: [domain],
          defaultRole: "MEMBER",
          neverAdmin: false,
        }),
      ).rejects.toMatchObject({ fieldErrors: { mode: expect.any(Array) } });
    } finally {
      vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3100");
    }
  });

  it("refuses an admin invitation while new accounts are never admins", async () => {
    await saveSignupPolicy(actor, {
      mode: "invite",
      domains: [],
      defaultRole: "MEMBER",
      neverAdmin: true,
    });
    await expect(
      createInvite({ email: address("inv"), name: "Inv", initials: "ZQI", role: "ADMIN" }, actor),
    ).rejects.toMatchObject({ fieldErrors: { role: expect.any(Array) } });
  });
});

describe("request access", () => {
  it("verifies, queues, notifies admins, and approval lets the person sign up", async () => {
    await saveSignupPolicy(actor, {
      mode: "request",
      domains: [domain.toUpperCase()],
      defaultRole: "ADMIN",
      neverAdmin: false,
    });
    const email = address("mira");
    await expect(
      requestAccess({ name: "Mira Testfeld", email: "x@elsewhere.example.test" }, request()),
    ).rejects.toMatchObject({ fieldErrors: { email: expect.any(Array) } });
    await requestAccess({ name: "Mira Testfeld", email, note: "Evening shows" }, request());
    expect(await listAccessRequests()).not.toContainEqual(expect.objectContaining({ email }));
    await expect(
      requestAccess({ name: "Mira", email: `two@${email}` }, request()),
    ).rejects.toMatchObject({ issues: expect.any(Array) });
    const token = await mailedToken(email);
    await verifyAccessRequest(token);
    await expect(verifyAccessRequest(token)).rejects.toThrow();
    const queued = (await listAccessRequests()).find((row) => row.email === email)!;
    expect(queued).toMatchObject({ name: "Mira Testfeld", note: "Evening shows" });
    expect(
      await db.notification.count({
        where: { userId: adminId, type: "ACCESS_REQUESTED", entityId: queued.id },
      }),
    ).toBe(1);

    await saveSignupPolicy(actor, {
      mode: "request",
      domains: [domain],
      defaultRole: "MEMBER",
      neverAdmin: true,
    });
    const member = await db.user.create({
      data: { email: address("member"), name: "Synthetic Member", initials: "ZQM" },
    });
    await expect(
      decideAccessRequest(queued.id, "approve", { id: member.id, ...actor }, request()),
    ).rejects.toMatchObject({ formErrors: [expect.any(String)] });
    expect(
      await decideAccessRequest(queued.id, "approve", { id: adminId, ...actor }, request()),
    ).toEqual({ decision: "approved", mailed: true });
    await expect(
      decideAccessRequest(queued.id, "decline", { id: adminId, ...actor }, request()),
    ).rejects.toThrow();
    const invitation = await db.invitation.findFirstOrThrow({ where: { email } });
    expect(invitation).toMatchObject({ role: "MEMBER", initials: "MT", acceptedAt: null });
    const mail = await db.mailDelivery.findFirstOrThrow({
      where: { kind: "invitation", recipient: email },
    });
    const link = JSON.parse(openSecret(`mail:${mail.id}`, mail.payload!)).text.match(
      /\/accept-invite\/(\S+)/,
    )![1] as string;
    const user = await acceptInvite(await resolveInvite(link), "a-valid-password-1");
    expect(await db.user.findUniqueOrThrow({ where: { id: user.id } })).toMatchObject({
      role: "MEMBER",
      emailVerified: true,
    });
    expect(await db.notification.count({ where: { entityId: queued.id, readAt: null } })).toBe(0);
  });

  it("answers the same for an address that already has an account, and declines cleanly", async () => {
    const taken = address("admin");
    await requestAccess({ name: "Someone", email: taken }, request());
    expect(await db.accessRequest.count({ where: { email: taken } })).toBe(0);
    expect(
      await db.mailDelivery.count({ where: { kind: "access-request", recipient: taken } }),
    ).toBe(0);

    const email = address("jon");
    await requestAccess({ name: "Jon Platzhalter", email }, request());
    await verifyAccessRequest(await mailedToken(email));
    const row = (await listAccessRequests()).find((r) => r.email === email)!;
    await requestAccess({ name: "Jon again", email }, request());
    expect(await db.accessRequest.count({ where: { email } })).toBe(1);
    expect(
      await decideAccessRequest(row.id, "decline", { id: adminId, ...actor }, request()),
    ).toEqual({
      decision: "declined",
    });
    expect(await db.invitation.count({ where: { email } })).toBe(0);
  });

  it("keeps request access stored when email stops working, so an unrelated save doesn't drop it", async () => {
    const policy = {
      mode: "request" as const,
      domains: [domain],
      defaultRole: "MEMBER" as const,
      neverAdmin: true,
    };
    await saveSignupPolicy(actor, policy);
    vi.stubEnv("BETTER_AUTH_URL", "");
    try {
      await saveSignupPolicy(actor, { ...policy, domains: [domain, `x.${domain}`] });
      expect(await getSignupPolicy()).toMatchObject({ mode: "request" });
    } finally {
      vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3100");
    }
    await saveSignupPolicy(actor, policy);
  });

  it("rate-limits repeated requests from one address", async () => {
    const email = address("flood");
    const fixed = () =>
      new Request("http://localhost:3100/request-access", {
        method: "POST",
        headers: { "X-Forwarded-For": "203.0.113.7" },
      });
    for (let i = 0; i < 3; i++) await requestAccess({ name: "Flood", email }, fixed());
    await expect(requestAccess({ name: "Flood", email }, fixed())).rejects.toMatchObject({
      formErrors: [expect.any(String)],
    });
  });

  it("remembers a used confirmation link without reopening it, and only for its holder", async () => {
    await saveSignupPolicy(actor, {
      mode: "request",
      domains: [domain],
      defaultRole: "MEMBER",
      neverAdmin: true,
    });
    const email = address("twice");
    await requestAccess({ name: "Twice Probe", email }, request());
    const token = await mailedToken(email);
    expect(await isAccessRequestConfirmed(token)).toBe(false);
    await verifyAccessRequest(token);
    expect(await isAccessRequestConfirmed(token)).toBe(true);
    await expect(verifyAccessRequest(token)).rejects.toThrow();
    expect(await isAccessRequestConfirmed("0".repeat(48))).toBe(false);
    expect(await isAccessRequestConfirmed(email)).toBe(false);

    const row = await db.accessRequest.findFirstOrThrow({ where: { email } });
    await decideAccessRequest(row.id, "decline", { id: adminId, ...actor }, request());
    expect(await isAccessRequestConfirmed(token)).toBe(true);
  });

  it("reads the queue a page at a time in a stable order", async () => {
    const before = await countAccessRequests();
    const verifiedAt = new Date("2001-01-01T00:00:00Z");
    await db.accessRequest.createMany({
      data: ["c", "a", "b"].map((id) => ({
        id: `page-${run}-${id}`,
        email: address(`page-${id}`),
        name: "Paged",
        expiresAt: verifiedAt,
        verifiedAt,
      })),
    });
    expect(await countAccessRequests()).toBe(before + 3);
    const first = await listAccessRequests({ offset: 0, limit: 2 });
    const second = await listAccessRequests({ offset: 2, limit: 1 });
    expect([...first, ...second].map((row) => row.id)).toEqual(
      ["a", "b", "c"].map((id) => `page-${run}-${id}`),
    );
  });

  it("writes the German confirmation mail in correct German", () => {
    expect(t("de", "signup.mail.verifyText", { link: "" })).toContain("einen Admin erreicht");
  });

  it("prunes unconfirmed requests at expiry and decided ones after 90 days", async () => {
    const now = new Date("2070-01-01T00:00:00Z");
    const day = 86_400_000;
    const base = { name: "Prune", expiresAt: now };
    const make = (id: string, data: object) =>
      db.accessRequest.create({ data: { ...base, email: address(id), ...data } });
    const gone = [
      await make("p1", { expiresAt: new Date(+now - 1) }),
      await make("p2", { verifiedAt: now, declinedAt: new Date(+now - 91 * day) }),
    ];
    const kept = [
      await make("p3", { expiresAt: new Date(+now + day) }),
      await make("p4", { verifiedAt: now, declinedAt: new Date(+now - 89 * day) }),
      await make("p5", {
        verifiedAt: new Date(+now - 400 * day),
        expiresAt: new Date(+now - 399 * day),
      }),
    ];
    expect(await pruneAccessRequests(now)).toBeGreaterThanOrEqual(2);
    const ids = (await db.accessRequest.findMany({ select: { id: true } })).map((r) => r.id);
    for (const row of gone) expect(ids).not.toContain(row.id);
    for (const row of kept) expect(ids).toContain(row.id);
  });

  it("the database refuses an approval without confirmation and two decisions", async () => {
    const at = new Date();
    await expect(
      db.accessRequest.create({
        data: { email: address("c1"), name: "C", expiresAt: at, approvedAt: at },
      }),
    ).rejects.toThrow();
    await expect(
      db.accessRequest.create({
        data: {
          email: address("c2"),
          name: "C",
          expiresAt: at,
          verifiedAt: at,
          approvedAt: at,
          declinedAt: at,
        },
      }),
    ).rejects.toThrow();
  });
});
