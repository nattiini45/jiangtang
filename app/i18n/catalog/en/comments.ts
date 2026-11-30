import type { commentsDe } from "../de/comments";

export const commentsEn = {
  "comments.title": "Comments",
  "comments.empty": "No comments yet.",
  "comments.label": "Comment",
  "comments.placeholder": "Write a comment…",
  "comments.submit": "Comment",
  "comments.sending": "Sending…",
  "comments.formerUser": "Former account",
  "comments.err.empty": "Write something first.",
  "comments.err.tooLong": "This comment is too long.",
} satisfies Record<keyof typeof commentsDe, string>;
