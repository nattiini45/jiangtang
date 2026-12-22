import { useEffect } from "react";

/*
 * A revalidation after the session has ended is a redirect to the sign-in page, and one
 * over a dropped connection is an error page: either throws away a report. While one is
 * open, live updates ask for the session first. While one is being sent they are skipped,
 * because the form reloads the page itself when it is done.
 */
let drafts = 0;
let sending = 0;

export function useDraftHold(isSending: boolean): void {
  useEffect(() => {
    drafts += 1;
    return () => {
      drafts -= 1;
    };
  }, []);
  useEffect(() => {
    if (!isSending) return;
    sending += 1;
    return () => {
      sending -= 1;
    };
  }, [isSending]);
}

export const holdsDraft = (): boolean => drafts > 0;

/** False while a report is being sent, when signed out, and when the server cannot be asked. */
export async function mayReload(): Promise<boolean> {
  if (sending) return false;
  try {
    const response = await fetch("/api/auth/get-session", { cache: "no-store" });
    return response.ok && (await response.json()) !== null && !sending;
  } catch {
    return false;
  }
}
