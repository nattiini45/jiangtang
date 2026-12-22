import { readFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { db } from "~/lib/db.server";
import { pruneStaleInvitations } from "~/domains/auth/auth.retention.server";
import { saveSignupPolicy, signupPolicySetting } from "~/domains/auth/signup-policy.server";
import {
  acceptInvite,
  changeInvitation,
  createInvite,
  listInvitations,
  resolveInvite,
} from "~/domains/auth/users.queries.server";

const prefix = `invitations-${crypto.randomUUID()}`;
const actor = { name: "Synthetic inviter" };
const emails: string[] = [];

async function invite(role: "ADMIN" | "MEMBER" = "MEMBER") {
  const email = `${prefix}-${emails.length}@example.test`;
  emails.push(email);
  const token = await createInvite(
    {
      email,
      name: "Synthetic invitee",
      initials: `ZV${String.fromCharCode(65 + emails.length)}`,
      role,
    },
    actor,
  );
  return { token, record: await resolveInvite(token) };
}

afterAll(async () => {
  const users = { email: { in: emails } };
  await db.account.deleteMany({ where: { user: users } });
  await db.user.deleteMany({ where: users });
  await db.invitation.deleteMany({
    where: { email: { in: [...emails, ...emails.map((e) => e.toUpperCase())] } },
  });
  await db.verification.deleteMany({ where: { identifier: { in: emails } } });
});

describe("invitation lifecycle", () => {
  it("lists metadata without a recoverable link and audits creation", async () => {
    const { token, record } = await invite();
    const row = (await listInvitations()).find((row) => row.id === record.id)!;
    expect(row).toMatchObject({ state: "pending", name: "Synthetic invitee", role: "MEMBER" });
    expect(row.expiresAt.getTime() - row.createdAt.getTime()).toBeCloseTo(7 * 86400000, -3);
    expect(JSON.stringify(row)).not.toContain(token);
    expect(row).not.toHaveProperty("tokenHash");
    const stored = await db.invitation.findUniqueOrThrow({ where: { id: record.id } });
    expect(stored.tokenHash).toHaveLength(64);
    expect(stored.tokenHash).not.toBe(token);
    const log = await db.activityLog.findFirstOrThrow({
      where: { entityId: row.email, action: "UserInvited" },
    });
    expect(JSON.stringify(log)).not.toContain(token);
  });

  it("revokes immediately, including a previously resolved invitation", async () => {
    const { token, record } = await invite();
    await changeInvitation(record.id, "revoke", actor);
    await expect(resolveInvite(token)).rejects.toThrow();
    await expect(acceptInvite(record, "a-valid-password-1")).rejects.toThrow();
    await expect(changeInvitation(record.id, "reissue", actor)).rejects.toThrow();
    expect((await listInvitations()).find((row) => row.id === record.id)?.state).toBe("revoked");
    expect(await db.user.count({ where: { email: record.email } })).toBe(0);
    expect(
      await db.activityLog.count({
        where: { action: "InvitationRevoked", entityId: record.email },
      }),
    ).toBe(1);
  });

  it("rotates pending and expired links, retains acceptance and leaves email unverified", async () => {
    const { token, record } = await invite();
    const rotated = (await changeInvitation(record.id, "reissue", actor))!;
    await expect(resolveInvite(token)).rejects.toThrow();
    await expect(acceptInvite(record, "a-valid-password-1")).rejects.toThrow();
    await db.invitation.update({
      where: { id: record.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await expect(resolveInvite(rotated)).rejects.toThrow();
    expect((await listInvitations()).find((row) => row.id === record.id)?.state).toBe("expired");
    const fresh = (await changeInvitation(record.id, "reissue", actor))!;
    await expect(resolveInvite(rotated)).rejects.toThrow();
    const user = await acceptInvite(await resolveInvite(fresh), "a-valid-password-1");
    expect(await db.user.findUnique({ where: { id: user.id } })).toMatchObject({
      emailVerified: false,
    });
    const row = (await listInvitations()).find((row) => row.id === record.id)!;
    expect(row.state).toBe("accepted");
    expect(row.acceptedAt).toBeInstanceOf(Date);
    await expect(resolveInvite(fresh)).rejects.toThrow();
    await expect(changeInvitation(record.id, "revoke", actor)).rejects.toThrow();
    expect(
      await db.activityLog.count({
        where: { action: "InvitationReissued", entityId: record.email },
      }),
    ).toBe(2);
  });

  it("concurrent re-issues leave only one working link", async () => {
    const { record } = await invite();
    const tokens = await Promise.all([
      changeInvitation(record.id, "reissue", actor),
      changeInvitation(record.id, "reissue", actor),
    ]);
    const results = await Promise.allSettled(tokens.map((token) => resolveInvite(token!)));
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  });

  it("refuses a second invitation while one is pending, and allows one after revoke", async () => {
    const { record } = await invite();
    const again = () =>
      createInvite(
        { email: record.email, name: "Replacement", initials: record.initials, role: "ADMIN" },
        actor,
      );
    await expect(again()).rejects.toMatchObject({
      fieldErrors: { email: [expect.stringMatching(/offene Einladung/)] },
    });
    await changeInvitation(record.id, "revoke", actor);
    expect(await resolveInvite(await again())).toMatchObject({ role: "ADMIN" });
  });

  it("refuses a second invitation while the first is expired", async () => {
    const { record } = await invite();
    await db.invitation.update({
      where: { id: record.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await expect(
      createInvite(
        { email: record.email, name: "Again", initials: record.initials, role: "MEMBER" },
        actor,
      ),
    ).rejects.toMatchObject({ fieldErrors: { email: expect.any(Array) } });
  });

  it("accepting one invitation revokes the other open ones for the same address", async () => {
    const { record } = await invite();
    const other = await db.invitation.create({
      data: {
        email: record.email.toUpperCase(),
        name: "Second",
        initials: "ZVQ",
        role: "MEMBER",
        tokenHash: "f".repeat(64),
        expiresAt: new Date(Date.now() - 1000),
      },
    });
    const legacy = await db.verification.create({
      data: { identifier: record.email, value: "{}", expiresAt: new Date(Date.now() + 60000) },
    });
    const user = await acceptInvite(record, "a-valid-password-1");
    const row = await db.invitation.findUniqueOrThrow({ where: { id: other.id } });
    expect(row.revokedAt).toBeInstanceOf(Date);
    expect(row.tokenHash).toBeNull();
    expect(await db.verification.findUnique({ where: { id: legacy.id } })).toBeNull();
    expect(
      await db.activityLog.count({
        where: { action: "InvitationRevoked", entityId: record.email, actorId: user.id },
      }),
    ).toBe(1);
    await expect(changeInvitation(other.id, "reissue", actor)).rejects.toThrow();
  });

  it("the retention sweep deletes expired and revoked invitations after 90 days only", async () => {
    const day = 86_400_000;
    const now = new Date("2070-06-01T00:00:00Z");
    const old = new Date(now.getTime() - 91 * day);
    const recent = new Date(now.getTime() - 89 * day);
    const email = `${prefix}-sweep@example.test`;
    emails.push(email);
    const base = { email, name: "Sweep", initials: "ZVS", role: "MEMBER" as const };
    const make = (data: object) =>
      db.invitation.create({ data: { ...base, expiresAt: now, ...data } });
    const gone = [await make({ expiresAt: old }), await make({ expiresAt: now, revokedAt: old })];
    const kept = [
      await make({ expiresAt: recent }),
      await make({ expiresAt: old, revokedAt: recent }),
      await make({ expiresAt: old, acceptedAt: old }),
      await make({ expiresAt: new Date(now.getTime() + day) }),
    ];
    expect(await pruneStaleInvitations(new Date(now.getTime() - 90 * day))).toBeGreaterThanOrEqual(
      2,
    );
    const left = await db.invitation.findMany({ where: { email }, select: { id: true } });
    expect(left.map((row) => row.id).sort()).toEqual(kept.map((row) => row.id).sort());
    expect(gone.every((row) => !left.some((l) => l.id === row.id))).toBe(true);
  });

  it("imports legacy links without changing the previous release's Verification storage", async () => {
    const email = `${prefix}-legacy@example.test`;
    emails.push(email);
    const token = crypto.randomUUID();
    const old = await db.verification.create({
      data: {
        identifier: email,
        value: JSON.stringify({ token, email, name: "Legacy", initials: "ZVI", role: "MEMBER" }),
        expiresAt: new Date(Date.now() + 60000),
      },
    });
    const sql = readFileSync(
      new URL(
        "../../../../prisma/migrations/20261110203000_invitations/migration.sql",
        import.meta.url,
      ),
      "utf8",
    );
    await db.$executeRawUnsafe(sql.slice(sql.indexOf("DO $$")));
    expect(await resolveInvite(token)).toMatchObject({ id: old.id, email });
    expect(await db.verification.findUnique({ where: { id: old.id } })).not.toBeNull();
    await changeInvitation(old.id, "revoke", actor);
    expect(await db.verification.findUnique({ where: { id: old.id } })).toBeNull();
    await expect(resolveInvite(token)).rejects.toThrow();
  });
});

describe("new accounts are never admins", () => {
  const setNeverAdmin = (neverAdmin: boolean) =>
    saveSignupPolicy(actor, { mode: "invite", domains: [], defaultRole: "MEMBER", neverAdmin });

  afterAll(async () => {
    await db.setting.deleteMany({ where: { key: signupPolicySetting.key } });
  });

  it("accepting an admin invitation issued before the switch creates a member", async () => {
    await setNeverAdmin(false);
    const { record } = await invite("ADMIN");
    await setNeverAdmin(true);
    const user = await acceptInvite(record, "a-valid-password-1");
    expect(await db.user.findUniqueOrThrow({ where: { id: user.id } })).toMatchObject({
      role: "MEMBER",
    });
    expect(await db.invitation.findUniqueOrThrow({ where: { id: record.id } })).toMatchObject({
      role: "MEMBER",
    });
    const log = await db.activityLog.findFirstOrThrow({
      where: { action: "InviteAccepted", entityId: user.id },
    });
    expect(log.data).toMatchObject({ role: "MEMBER" });
    await setNeverAdmin(false);
    expect(await db.user.findUniqueOrThrow({ where: { id: user.id } })).toMatchObject({
      role: "MEMBER",
    });
  });

  it("re-issuing an admin invitation while the switch is on makes it a member invitation", async () => {
    await setNeverAdmin(false);
    const { record } = await invite("ADMIN");
    await setNeverAdmin(true);
    const fresh = (await changeInvitation(record.id, "reissue", actor))!;
    expect(await resolveInvite(fresh)).toMatchObject({ role: "MEMBER" });
    const log = await db.activityLog.findFirstOrThrow({
      where: { action: "InvitationReissued", entityId: record.email },
    });
    expect(log.data).toMatchObject({ role: "MEMBER" });
    await setNeverAdmin(false);
    const user = await acceptInvite(await resolveInvite(fresh), "a-valid-password-1");
    expect(await db.user.findUniqueOrThrow({ where: { id: user.id } })).toMatchObject({
      role: "MEMBER",
    });
  });

  it("keeps the admin role of an open invitation while the switch is off", async () => {
    await setNeverAdmin(false);
    const { record } = await invite("ADMIN");
    const fresh = (await changeInvitation(record.id, "reissue", actor))!;
    const user = await acceptInvite(await resolveInvite(fresh), "a-valid-password-1");
    expect(await db.user.findUniqueOrThrow({ where: { id: user.id } })).toMatchObject({
      role: "ADMIN",
    });
  });
});
