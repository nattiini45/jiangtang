import { NotificationType } from "~/generated/prisma/enums";
import { txWithAudit, type AuditActor } from "~/lib/audit.server";
import { NotFoundError } from "~/lib/errors.server";
import { emitChange } from "~/lib/realtime/emit.server";
import { tr } from "~/i18n/request-locale.server";
import { createNotificationInTx } from "~/domains/notifications/notifications.mutations.server";
import { queueNotificationEmails } from "~/domains/notifications/notification-email.server";
import type { CommentParent } from "./comments.schema";

/**
 * Adds a comment and, in the same transaction, one COMMENT_ADDED notification
 * per interested person: a task's assignees, or a ticket's assignees and
 * reporter. The author is never notified about their own words.
 */
export async function addComment(actor: AuditActor, parent: CommentParent, body: string) {
  const entityType = "taskId" in parent ? "task" : "ticket";
  const entityId = "taskId" in parent ? parent.taskId : parent.ticketId;
  const { comment, notifications } = await txWithAudit(actor, async (tx, audit) => {
    let title: string;
    let recipients: (string | null)[];
    if ("taskId" in parent) {
      const task = await tx.task.findUnique({
        where: { id: parent.taskId },
        select: { title: true, assignees: { select: { userId: true } } },
      });
      if (!task) throw new NotFoundError(tr("err.task.notFound"));
      title = task.title;
      recipients = task.assignees.map((a) => a.userId);
    } else {
      const ticket = await tx.ticket.findUnique({
        where: { id: parent.ticketId },
        select: { title: true, reporterId: true, assignees: { select: { id: true } } },
      });
      if (!ticket) throw new NotFoundError(tr("err.ticket.notFound"));
      title = ticket.title;
      recipients = [...ticket.assignees.map((a) => a.id), ticket.reporterId];
    }
    const comment = await tx.comment.create({
      data: { ...parent, body, authorId: actor.id ?? null },
    });
    await audit({ action: "CommentAdded", entityType, entityId, data: { commentId: comment.id } });
    const notifications = [];
    for (const userId of new Set(recipients)) {
      if (!userId || userId === actor.id) continue;
      notifications.push(
        await createNotificationInTx(tx, {
          userId,
          type: NotificationType.COMMENT_ADDED,
          entityType,
          entityId,
          data: { title },
        }),
      );
    }
    await queueNotificationEmails(tx, notifications);
    return { comment, notifications };
  });
  await emitChange({ entityType, id: entityId, op: "updated" });
  for (const row of notifications) {
    await emitChange({ entityType: "notification", id: row.id, op: "created" });
  }
  return comment;
}
