import { db } from "~/lib/db.server";
import { COMMENT_THREAD_LIMIT, type CommentParent } from "./comments.schema";

// Newest first so a long thread keeps its latest part; callers get it back in reading order.

export async function listComments(parent: CommentParent) {
  const rows = await db.comment.findMany({
    where: parent,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: COMMENT_THREAD_LIMIT + 1,
    select: {
      id: true,
      body: true,
      createdAt: true,
      author: { select: { id: true, name: true } },
    },
  });
  return {
    comments: rows.slice(0, COMMENT_THREAD_LIMIT).reverse(),
    olderHidden: rows.length > COMMENT_THREAD_LIMIT,
  };
}
