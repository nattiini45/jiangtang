/** Uploads each photo to the ticket and returns the ones that did not arrive. */
export async function uploadTicketPhotos(ticketId: string, photos: File[], redirectTo: string) {
  const failed: File[] = [];
  for (const photo of photos) {
    const data = new FormData();
    data.set("file", photo);
    data.set("ticketId", ticketId);
    data.set("category", "TICKET");
    data.set("redirectTo", redirectTo);
    try {
      const response = await fetch("/attachments/upload", { method: "POST", body: data });
      if (!response.ok || new URL(response.url).searchParams.has("uploadError")) failed.push(photo);
    } catch {
      failed.push(photo);
    }
  }
  return failed;
}
