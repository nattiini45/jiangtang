import { db } from "~/lib/db.server";
import type { CommentParent } from "./comments.schema";

export function listComments(parent: CommentParent) {
  return db.comment.findMany({
    where: parent,
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      body: true,
      createdAt: true,
      author: { select: { id: true, name: true, initials: true } },
    },
  });
}
