import { expect, test, type Page } from "@playwright/test";
import { db } from "~/lib/db.server";
import { t } from "~/i18n";
import { categoryForKind } from "~/lib/equipment-kinds/kinds.server";
import { runPrefix } from "./run";

const roomIds: string[] = [];
const photo = {
  name: "fault.png",
  mimeType: "image/png",
  buffer: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  ),
};

async function hall(suffix: string) {
  const name = `${runPrefix()}faults ${suffix}`;
  const room = await db.room.create({ data: { name, slug: name.replaceAll(" ", "-") } });
  roomIds.push(room.id);
  const kind = await db.equipmentKind.findFirstOrThrow({ where: { systemKey: "projector" } });
  const device = await db.equipment.create({
    data: {
      roomId: room.id,
      kindId: kind.id,
      category: categoryForKind(kind.systemKey),
      name: "Synthetic projector",
    },
  });
  const picture = await db.roomFunction.findUniqueOrThrow({ where: { systemKey: "picture" } });
  return { room, device, picture };
}

async function resolve(page: Page, path: string) {
  await page.goto(path);
  await expect(page.locator("html")).toHaveAttribute("data-hydrated", "true");
  await page
    .getByRole("textbox", { name: t("de", "functions.fixes.helped") })
    .fill("Synthetic repair");
  await page.getByRole("button", { name: t("de", "tickets.detail.resolve"), exact: true }).click();
  await expect
    .poll(async () => (await db.ticket.findUniqueOrThrow({ where: { id: ticketId(path) } })).status)
    .toBe("RESOLVED");
}

const ticketId = (path: string) => path.split("/").at(-1)!;

test.afterAll(async () => {
  const tickets = { roomId: { in: roomIds } };
  await db.attachment.deleteMany({ where: { ticket: tickets } });
  await db.ticket.deleteMany({ where: tickets });
  await db.equipment.deleteMany({ where: { roomId: { in: roomIds } } });
  await db.room.deleteMany({ where: { id: { in: roomIds } } });
  await db.$disconnect();
});

test("a fault reported on the desktop hall page changes the hall until it is resolved", async ({
  page,
  baseURL,
}) => {
  const { room, device, picture } = await hall("desktop");
  await page.context().addCookies([
    { name: "locale", value: "de", url: baseURL! },
    { name: "view", value: "desktop", url: baseURL! },
  ]);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/rooms/${room.slug}`);
  await expect(page.locator("html")).toHaveAttribute("data-hydrated", "true");
  const allGood = page.getByTitle(t("de", "status.room.ALL_GOOD"), { exact: true });
  const broken = page.getByTitle(t("de", "functions.hall.down", { name: picture.name }), {
    exact: true,
  });
  await expect(allGood).toBeVisible();

  const trigger = page.getByRole("button", {
    name: t("de", "functions.reportFor", { name: picture.name }),
    exact: true,
  });
  await trigger.click();
  const form = page.getByRole("form");
  await form.getByRole("radio", { name: t("de", "functions.state.DOWN"), exact: true }).check();
  await form.getByRole("combobox").selectOption(device.id);
  await form.locator('input[type="file"]').setInputFiles(photo);
  await form.getByRole("button", { name: t("de", "mobile.entry.submit"), exact: true }).click();

  await expect(broken).toBeVisible();
  await expect(allGood).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(page).toHaveURL(new RegExp(`/rooms/${room.slug}$`));
  const fault = await db.ticket.findFirstOrThrow({
    where: { roomId: room.id },
    include: { attachments: true },
  });
  expect(fault).toMatchObject({
    channel: "DESKTOP",
    functionId: picture.id,
    equipmentId: device.id,
    impact: "DOWN",
  });
  expect(fault.attachments).toHaveLength(1);

  await resolve(page, `/tickets/${fault.id}`);
  await page.goto(`/rooms/${room.slug}`);
  await expect(allGood).toBeVisible();
  await expect(broken).toHaveCount(0);
});

test("a fault reported from the phone's hall page changes the hall until it is resolved", async ({
  page,
  baseURL,
}) => {
  const { room, picture } = await hall("phone");
  await page.context().addCookies([
    { name: "locale", value: "de", url: baseURL! },
    { name: "view", value: "mobile", url: baseURL! },
  ]);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/m/rooms/${room.slug}`);
  await expect(page.locator("html")).toHaveAttribute("data-hydrated", "true");
  const allGood = page.getByTitle(t("de", "status.room.ALL_GOOD"), { exact: true });
  const limited = page.getByTitle(t("de", "functions.hall.limited", { name: picture.name }), {
    exact: true,
  });
  await expect(allGood).toBeVisible();

  await page
    .getByRole("link", {
      name: t("de", "functions.reportFor", { name: picture.name }),
      exact: true,
    })
    .click();
  await expect(page.getByRole("radio", { name: picture.name, exact: true })).toBeChecked();
  await page.getByRole("radio", { name: t("de", "functions.state.LIMITED"), exact: true }).check();
  await page.getByRole("button", { name: t("de", "mobile.entry.submit"), exact: true }).click();

  await expect(page).toHaveURL(new RegExp(`/m/rooms/${room.slug}`));
  await expect(limited).toBeVisible();
  await expect(allGood).toHaveCount(0);
  const fault = await db.ticket.findFirstOrThrow({ where: { roomId: room.id } });
  expect(fault.channel).toBe("PHONE");

  await resolve(page, `/m/tickets/${fault.id}`);
  await page.goto(`/m/rooms/${room.slug}`);
  await expect(allGood).toBeVisible();
  await expect(limited).toHaveCount(0);
});
