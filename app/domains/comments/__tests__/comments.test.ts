import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { db } from "~/lib/db.server";
import { getJobQueue, startJobQueue, stopJobQueue } from "~/lib/jobs.server";
import { openSecret } from "~/lib/settings.server";
import { MAIL_QUEUE, registerMailWorker, saveSmtp } from "~/domains/mail/mail.server";
import { createTask } from "~/domains/tasks/tasks.mutations.server";
import { addComment } from "~/domains/comments/comments.mutations.server";
import { listComments } from "~/domains/comments/comments.queries.server";

const marker = randomUUID();
const { failAfterQueue } = vi.hoisted(() => ({ failAfterQueue: { on: false, seen: vi.fn() } }));
vi.mock("nodemailer", () => ({ createTransport: () => ({ sendMail: vi.fn() }) }));
vi.mock("~/domains/notifications/notification-email.server", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("~/domains/notifications/notification-email.server")>();
  return {
    queueNotificationEmails: async (
      ...args: Parameters<typeof original.queueNotificationEmails>
    ) => {
      await original.queueNotificationEmails(...args);
      if (!failAfterQueue.on) return;
      const [tx, rows] = args;
      failAfterQueue.seen(
        await tx.comment.count({ where: { taskId: rows[0]?.entityId } }),
        rows.length,
        await tx.mailDelivery.count({ where: { recipient: emails[1] } }),
      );
      throw new Error("roll back");
    },
  };
});

const emails = ["author", "assignee", "reporter"].map((n) => `${marker}-${n}@example.test`);
const baseUrl = "https://workspace.example.test";
const smtp = {
  host: "smtp.example.test",
  port: 587,
  tls: "starttls" as const,
  from: "sender@example.test",
  username: "synthetic-login",
  password: "synthetic credential",
  enabled: true,
  clearPassword: false,
};
let author: { id: string; name: string };
let assignee: string;
let reporter: string;

function deliveries() {
  return db.mailDelivery.findMany({ where: { recipient: { in: emails } } });
}

beforeAll(async () => {
  vi.stubEnv("SETTINGS_ENCRYPTION_KEY", "d4".repeat(32));
  vi.stubEnv("BETTER_AUTH_URL", baseUrl);
  await startJobQueue();
  await registerMailWorker();
  await getJobQueue()!.offWork(MAIL_QUEUE, { wait: true });
  const [a, b, c] = await Promise.all(
    emails.map((email, i) =>
      db.user.create({ data: { email, name: `Fixture ${i}`, emailVerified: true } }),
    ),
  );
  author = { id: a!.id, name: a!.name };
  assignee = b!.id;
  reporter = c!.id;
});

beforeEach(async () => {
  await saveSmtp({}, smtp);
});

afterEach(async () => {
  await db.notification.deleteMany({ where: { userId: { in: [author.id, assignee, reporter] } } });
  await db.task.deleteMany({ where: { title: { contains: marker } } });
  await db.ticket.deleteMany({ where: { title: { contains: marker } } });
  await db.mailDelivery.deleteMany({ where: { recipient: { in: emails } } });
  await getJobQueue()!.deleteAllJobs(MAIL_QUEUE);
});

afterAll(async () => {
  try {
    await db.user.deleteMany({ where: { email: { in: emails } } });
    await db.setting.deleteMany({ where: { key: "smtp" } });
  } finally {
    await stopJobQueue();
    vi.unstubAllEnvs();
  }
});

async function taskFor(...userIds: string[]) {
  return createTask(
    {},
    { title: `Projector ${marker}`, body: "", status: "TODO", labels: [] },
    userIds.map((userId) => ({ userId })),
  );
}

it("rejects a comment with no parent or with two parents", async () => {
  const task = await taskFor();
  const ticket = await db.ticket.create({ data: { type: "INCIDENT", title: `Hum ${marker}` } });
  await expect(db.comment.create({ data: { body: "orphan" } })).rejects.toThrow(
    /comment_one_parent/,
  );
  await expect(
    db.comment.create({ data: { body: "both", taskId: task.id, ticketId: ticket.id } }),
  ).rejects.toThrow(/comment_one_parent/);
});

it("notifies the task's assignees but never the author, and mails a link back", async () => {
  const task = await taskFor(assignee, author.id);
  await db.notification.deleteMany({ where: { entityId: task.id } });
  await db.mailDelivery.deleteMany({ where: { recipient: { in: emails } } });

  await addComment(
    author,
    { taskId: task.id },
    "Lamp hours at 3,000.\nSee https://example.test/a.",
  );

  expect((await listComments({ taskId: task.id })).comments).toMatchObject([
    { body: "Lamp hours at 3,000.\nSee https://example.test/a.", author: { id: author.id } },
  ]);
  expect(await db.notification.findMany({ where: { entityId: task.id } })).toMatchObject([
    { userId: assignee, type: "COMMENT_ADDED", entityType: "task" },
  ]);
  const [mail, ...others] = await deliveries();
  expect(others).toEqual([]);
  expect(mail).toMatchObject({ recipient: emails[1], kind: "notification:COMMENT_ADDED" });
  expect(JSON.parse(openSecret(`mail:${mail!.id}`, mail!.payload!)).text).toContain(
    `${baseUrl}/tasks/${task.id}`,
  );
});

it("shows the latest 200 comments and says older ones are hidden", async () => {
  const task = await taskFor();
  const start = Date.parse("2026-11-01T08:00:00.000Z");
  await db.comment.createMany({
    data: Array.from({ length: 201 }, (_, i) => ({
      taskId: task.id,
      body: `Note ${i}`,
      createdAt: new Date(start + i * 60_000),
    })),
  });
  const { comments, olderHidden } = await listComments({ taskId: task.id });
  expect(olderHidden).toBe(true);
  expect(comments).toHaveLength(200);
  expect(comments[0]!.body).toBe("Note 1");
  expect(comments.at(-1)!.body).toBe("Note 200");
  await db.comment.deleteMany({ where: { taskId: task.id, body: "Note 0" } });
  expect((await listComments({ taskId: task.id })).olderHidden).toBe(false);
});

it("notifies a ticket's assignees and reporter once each", async () => {
  const ticket = await db.ticket.create({
    data: {
      type: "INCIDENT",
      title: `Hum ${marker}`,
      reporterId: reporter,
      assignees: { connect: [{ id: assignee }, { id: reporter }] },
    },
  });
  await addComment(author, { ticketId: ticket.id }, "Ground loop on input 2.");
  const rows = await db.notification.findMany({ where: { entityId: ticket.id } });
  expect(rows.map((row) => row.userId).sort()).toEqual([assignee, reporter].sort());
});

it("keeps the inbox row but sends no mail when the recipient switched the type off", async () => {
  await db.user.update({
    where: { id: assignee },
    data: { notificationEmailOptOuts: ["COMMENT_ADDED"] },
  });
  try {
    const task = await taskFor(assignee);
    await db.mailDelivery.deleteMany({ where: { recipient: { in: emails } } });
    await addComment(author, { taskId: task.id }, "Done.");
    expect(
      await db.notification.count({ where: { entityId: task.id, type: "COMMENT_ADDED" } }),
    ).toBe(1);
    expect(await deliveries()).toEqual([]);
  } finally {
    await db.user.update({ where: { id: assignee }, data: { notificationEmailOptOuts: [] } });
  }
});

it("writes the comment, its notification and its mail in one transaction", async () => {
  const task = await taskFor(assignee);
  await db.notification.deleteMany({ where: { entityId: task.id } });
  await db.mailDelivery.deleteMany({ where: { recipient: { in: emails } } });
  failAfterQueue.on = true;
  try {
    await expect(addComment(author, { taskId: task.id }, "rolled back")).rejects.toThrow(
      "roll back",
    );
  } finally {
    failAfterQueue.on = false;
  }
  expect(failAfterQueue.seen).toHaveBeenCalledWith(1, 1, 1);
  expect(await db.comment.count({ where: { taskId: task.id } })).toBe(0);
  expect(await db.notification.count({ where: { entityId: task.id } })).toBe(0);
  expect(await deliveries()).toEqual([]);
});
