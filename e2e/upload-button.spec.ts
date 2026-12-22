import { expect, test } from "@playwright/test";
import { db } from "~/lib/db.server";
import { t } from "~/i18n";
import { runPrefix } from "./run";

let ticketId: string;

test.beforeAll(async () => {
  const ticket = await db.ticket.create({
    data: { title: `${runPrefix()}upload-button`, type: "REQUEST" },
  });
  ticketId = ticket.id;
});

test.afterAll(async () => {
  await db.ticket.delete({ where: { id: ticketId } });
  await db.$disconnect();
});

test("leaving a ticket does not turn its upload button into an upload in progress", async ({
  page,
}) => {
  await page.goto(`/tickets/${ticketId}`);
  await page.waitForSelector("html[data-hydrated]");
  const button = page.locator('form[action="/attachments/upload"] button[type="submit"]');
  await expect(button).toHaveText(t("de", "upload.submit"));

  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    (url) => url.pathname.endsWith(".data"),
    async (route) => {
      await held;
      await route.continue();
    },
  );
  const leaving = page.waitForRequest((request) => request.url().includes(".data"));
  await page.locator('a[href="/inventory"]').first().click();
  await leaving;

  await expect(page).toHaveURL(new RegExp(`/tickets/${ticketId}$`));
  await expect(page.locator('[aria-hidden="false"] > .animate-nav-progress')).toBeAttached();
  await expect(button).toHaveText(t("de", "upload.submit"));
  await expect(button).toBeEnabled();
  release();
});
