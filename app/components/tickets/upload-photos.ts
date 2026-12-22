import { CAPTURE_OWNER_HEADER } from "~/lib/pwa/offline-queue";

/** Uploads each photo to the ticket and returns the ones that did not arrive. */
export async function uploadTicketPhotos(
  ticketId: string,
  photos: File[],
  redirectTo: string,
  owner?: string,
) {
  const failed: File[] = [];
  for (const photo of photos) {
    const data = new FormData();
    data.set("file", photo);
    data.set("ticketId", ticketId);
    data.set("category", "TICKET");
    data.set("redirectTo", redirectTo);
    try {
      const response = await fetch("/attachments/upload", {
        method: "POST",
        body: data,
        headers: owner ? { [CAPTURE_OWNER_HEADER]: owner } : {},
      });
      const landed = new URL(response.url);
      // An expired session answers with the sign-in page, and that is a 200.
      if (!response.ok || landed.pathname === "/login" || landed.searchParams.has("uploadError"))
        failed.push(photo);
    } catch {
      failed.push(photo);
    }
  }
  return failed;
}
