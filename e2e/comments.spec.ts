import { expect, test, type Page } from "@playwright/test";

async function firstDetailId(page: Page, kind: "tasks" | "tickets") {
  await page.goto(`/${kind}`);
  const href = await page
    .locator(`a[href^="/${kind}/"]:not([href="/${kind}/new"]):not([href="/${kind}/import"])`)
    .first()
    .getAttribute("href");
  return href!.split("/").pop()!;
}

async function postComment(page: Page, text: string) {
  const thread = page.getByRole("region", { name: "Kommentare" });
  const box = thread.getByRole("textbox", { name: "Kommentar" });
  await box.fill(text);
  await thread.getByRole("button", { name: "Kommentieren" }).click();
  await expect(thread.getByText(text.split("\n")[0]!)).toBeVisible();
  await expect(box).toHaveValue("");
  return thread;
}

test("a comment on a task posted on desktop shows on the phone, with its link", async ({
  page,
}) => {
  const id = await firstDetailId(page, "tasks");
  const text = `Lamp hours checked ${Date.now()}\nManual: https://example.test/manual`;
  await page.goto(`/tasks/${id}`);
  const thread = await postComment(page, text);
  await expect(
    thread.getByRole("link", { name: "https://example.test/manual" }).last(),
  ).toHaveAttribute("rel", /noopener/);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/m/tasks/${id}`);
  await expect(
    page.getByRole("region", { name: "Kommentare" }).getByText(text.split("\n")[0]!),
  ).toBeVisible();
});

test("comments posted from the phone on a task and on a ticket show on desktop", async ({
  page,
}) => {
  for (const kind of ["tasks", "tickets"] as const) {
    const id = await firstDetailId(page, kind);
    const text = `Typed on the phone ${kind} ${Date.now()}`;
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/m/${kind}/${id}`);
    await postComment(page, text);

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/${kind}/${id}`);
    await expect(page.getByRole("region", { name: "Kommentare" }).getByText(text)).toBeVisible();
  }
});
