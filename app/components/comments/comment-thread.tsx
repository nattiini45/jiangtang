import { Fragment, useEffect, useId, useRef } from "react";
import { Form, useNavigation } from "react-router";
import { Button } from "@ui-sdk/react/button";
import { Textarea } from "@ui-sdk/react/textarea";
import { buttonVariants } from "~/components/ui/button";
import { fieldClassName } from "~/components/ui/input";
import { COMMENT_MAX_LENGTH, COMMENT_THREAD_LIMIT } from "~/domains/comments/comments.schema";
import { formatDateTime } from "~/i18n/format";
import { useLocale, useT } from "~/i18n/use-t";
import { cn } from "~/lib/utils";

export interface CommentView {
  id: string;
  body: string;
  createdAt: Date | string;
  author: { id: string; name: string } | null;
}

const URL_PATTERN = /https?:\/\/[^\s<>"]+/g;

/** Plain text with its line breaks; http(s) URLs become links, nothing else is interpreted. */
export function CommentBody({ text }: { text: string }) {
  const parts: React.ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(URL_PATTERN)) {
    // Sentence punctuation right after a URL belongs to the sentence.
    const url = match[0].replace(/[.,;:!?)\]]+$/, "");
    const start = match.index;
    parts.push(text.slice(last, start));
    parts.push(
      <a
        key={start}
        href={url}
        target="_blank"
        rel="noopener noreferrer nofollow"
        className="text-primary break-all underline underline-offset-2"
      >
        {url}
      </a>,
    );
    last = start + url.length;
  }
  parts.push(text.slice(last));
  return (
    <p className="text-sm break-words whitespace-pre-wrap">
      {parts.map((part, i) => (
        <Fragment key={i}>{part}</Fragment>
      ))}
    </p>
  );
}

export function CommentThread({
  thread: { comments, olderHidden },
  error,
  mobile = false,
}: {
  thread: { comments: CommentView[]; olderHidden: boolean };
  error?: string;
  mobile?: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const navigation = useNavigation();
  const sending = navigation.formData?.get("_action") === "comment";
  const ids = useId();
  const form = useRef<HTMLFormElement>(null);
  const wasSending = useRef(false);
  // Clear only after this form's own submit succeeded; a live refetch from a colleague's
  // comment must not wipe a half-written reply.
  useEffect(() => {
    if (wasSending.current && !sending && !error) form.current?.reset();
    wasSending.current = sending;
  }, [sending, error]);
  return (
    <section
      aria-labelledby={`${ids}-heading`}
      className={cn(
        "bg-card shadow-surface-2 flex flex-col gap-3 rounded-lg",
        mobile ? "p-3" : "p-4",
      )}
    >
      <h2
        id={`${ids}-heading`}
        className={mobile ? "text-muted-foreground text-xs" : "text-base font-semibold"}
      >
        {t("comments.title")}
      </h2>
      {olderHidden ? (
        <p className="text-muted-foreground text-xs">
          {t("comments.olderHidden", { count: COMMENT_THREAD_LIMIT })}
        </p>
      ) : null}
      {comments.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t("comments.empty")}</p>
      ) : (
        <ol className="flex flex-col gap-3">
          {comments.map((comment) => (
            <li key={comment.id} className="flex flex-col gap-1">
              <p className="flex flex-wrap items-baseline gap-x-2 text-xs">
                <span className="font-semibold">
                  {comment.author?.name ?? t("comments.formerUser")}
                </span>
                <time
                  className="text-muted-foreground nums"
                  dateTime={new Date(comment.createdAt).toISOString()}
                >
                  {formatDateTime(locale, comment.createdAt)}
                </time>
              </p>
              <CommentBody text={comment.body} />
            </li>
          ))}
        </ol>
      )}
      <Form ref={form} method="post" preventScrollReset className="flex flex-col gap-2">
        <input type="hidden" name="_action" value="comment" />
        <label htmlFor={`${ids}-body`} className="sr-only">
          {t("comments.label")}
        </label>
        <Textarea
          id={`${ids}-body`}
          name="comment"
          required
          rows={mobile ? 3 : 2}
          maxLength={COMMENT_MAX_LENGTH}
          placeholder={t("comments.placeholder")}
          enterKeyHint="enter"
          autoComplete="off"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${ids}-error` : undefined}
          className={cn(
            fieldClassName,
            "field-sizing-content max-h-80 min-h-20 p-3",
            mobile && "text-base",
          )}
        />
        {error ? (
          <p id={`${ids}-error`} role="alert" className="text-destructive text-sm">
            {error}
          </p>
        ) : null}
        <Button
          type="submit"
          disabled={sending}
          className={cn(
            buttonVariants({ variant: "secondary" }),
            "self-start",
            mobile && "min-h-11",
          )}
        >
          {t(sending ? "comments.sending" : "comments.submit")}
        </Button>
      </Form>
    </section>
  );
}
