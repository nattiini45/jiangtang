import { z } from "zod";
import { msgKey } from "~/i18n";

export const COMMENT_MAX_LENGTH = 10_000;
export const COMMENT_THREAD_LIMIT = 200;

export const commentCreateSchema = z.object({
  comment: z
    .string()
    .trim()
    .min(1, msgKey("comments.err.empty"))
    .max(COMMENT_MAX_LENGTH, msgKey("comments.err.tooLong")),
});

export type CommentParent = { taskId: string } | { ticketId: string };
