import { db } from "~/lib/db.server";
import type { CommentParent } from "./comments.schema";

// Newest first so a long thread keeps its latest part; callers get it back in reading order.
export const COMMENT_THREAD_LIMIT = 200;

export async function listComments(parent: CommentParent) {
  const rows = await db.comment.findMany({
    where: parent,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: COMMENT_THREAD_LIMIT,
    select: {
      id: true,
      body: true,
      createdAt: true,
      author: { select: { id: true, name: true } },
    },
  });
  return rows.reverse();
}
