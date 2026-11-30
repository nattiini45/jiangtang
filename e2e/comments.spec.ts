import { expect, test } from "@playwright/test";

test("a comment on a task shows on desktop and on the phone, with its link", async ({ page }) => {
  const text = `Lamp hours checked ${Date.now()}\nManual: https://example.test/manual`;
  await page.goto("/tasks");
  const href = await page
    .locator('a[href^="/tasks/"]:not([href="/tasks/new"]):not([href="/tasks/import"])')
    .first()
    .getAttribute("href");
  const id = href!.split("/").pop()!;
  await page.goto(`/tasks/${id}`);

  const thread = page.getByRole("region", { name: "Kommentare" });
  await thread.getByRole("textbox", { name: "Kommentar" }).fill(text);
  await thread.getByRole("button", { name: "Kommentieren" }).click();
  await expect(thread.getByText(text.split("\n")[0]!)).toBeVisible();
  await expect(thread.getByRole("textbox", { name: "Kommentar" })).toHaveValue("");
  await expect(
    thread.getByRole("link", { name: "https://example.test/manual" }).last(),
  ).toHaveAttribute("rel", /noopener/);
  if (process.env.COMMENT_SHOTS)
    await thread.screenshot({ path: `${process.env.COMMENT_SHOTS}/desktop.png` });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/m/tasks/${id}`);
  const mobile = page.getByRole("region", { name: "Kommentare" });
  await expect(mobile.getByText(text.split("\n")[0]!)).toBeVisible();
  await mobile.getByRole("button", { name: "Kommentieren" }).click();
  await expect(mobile.getByRole("textbox", { name: "Kommentar" })).toBeFocused();
  if (process.env.COMMENT_SHOTS)
    await page.screenshot({ path: `${process.env.COMMENT_SHOTS}/mobile.png`, fullPage: true });
});
