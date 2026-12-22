import { expect, test, type Page } from "@playwright/test";
import { db } from "~/lib/db.server";
import { t } from "~/i18n";
import { categoryForKind } from "~/lib/equipment-kinds/kinds.server";
import { runPrefix } from "./run";

const roomIds: string[] = [];
const userIds: string[] = [];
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
  await db.user.deleteMany({ where: { id: { in: userIds } } });
  await db.$disconnect();
});

async function secondAccount() {
  const admin = await db.user.findUniqueOrThrow({
    where: { email: process.env.ADMIN_EMAIL },
    include: { accounts: { where: { providerId: "credential" } } },
  });
  const email = `${runPrefix()}second@example.test`.toLowerCase().replaceAll(" ", "-");
  const user = await db.user.create({
    data: { email, name: "Synthetic second account", emailVerified: true },
  });
  userIds.push(user.id);
  await db.account.create({
    data: {
      userId: user.id,
      accountId: user.id,
      providerId: "credential",
      password: admin.accounts[0].password,
    },
  });
  return email;
}

async function signIn(page: Page, baseURL: string, email: string) {
  await page.context().clearCookies({ name: /session/ });
  const response = await page.request.post("/api/auth/sign-in/email", {
    headers: { origin: baseURL },
    data: { email, password: process.env.ADMIN_PASSWORD },
  });
  expect(response.ok()).toBe(true);
}

/** Opens the page and waits for the revalidation the live stream starts with. */
async function openSettled(page: Page, path: string) {
  const revalidated = page.waitForResponse(
    (response) => response.request().method() === "GET" && response.url().includes(`${path}.data`),
  );
  await page.goto(path);
  await expect(page.locator("html")).toHaveAttribute("data-hydrated", "true");
  await revalidated;
}

async function desktop(page: Page, baseURL: string) {
  await page.context().addCookies([
    { name: "locale", value: "de", url: baseURL },
    { name: "view", value: "desktop", url: baseURL },
  ]);
  await page.setViewportSize({ width: 1280, height: 900 });
}

const trigger = (page: Page, name: string) =>
  page.getByRole("button", { name: t("de", "functions.reportFor", { name }), exact: true });
const submit = (page: Page) =>
  page.getByRole("button", { name: t("de", "mobile.entry.submit"), exact: true });
const limitedChoice = (page: Page) =>
  page.getByRole("radio", { name: t("de", "functions.state.LIMITED"), exact: true });
const noteField = (page: Page) => page.getByRole("textbox", { name: t("de", "functions.note") });

test("the desktop report keeps what was typed while signed out or signed in as someone else", async ({
  page,
  baseURL,
}) => {
  const { room, picture } = await hall("session");
  const other = await secondAccount();
  await desktop(page, baseURL!);
  await openSettled(page, `/rooms/${room.slug}`);
  await trigger(page, picture.name).click();
  await limitedChoice(page).check();
  await noteField(page).fill("Synthetic note that must stay");
  const signedOut = page.getByRole("alert").filter({ hasText: t("de", "functions.signedOut") });

  await page.context().clearCookies({ name: /session/ });
  await submit(page).click();
  await expect(signedOut).toBeVisible();
  await expect(noteField(page)).toHaveValue("Synthetic note that must stay");
  expect(await db.ticket.count({ where: { roomId: room.id } })).toBe(0);

  await signIn(page, baseURL!, other);
  const refused = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" && response.url().includes("/m/tickets/new"),
  );
  await submit(page).click();
  expect((await refused).status()).toBe(403);
  await expect(signedOut).toBeVisible();
  await expect(noteField(page)).toHaveValue("Synthetic note that must stay");
  expect(await db.ticket.count({ where: { roomId: room.id } })).toBe(0);

  await signIn(page, baseURL!, process.env.ADMIN_EMAIL!);
  await submit(page).click();
  await expect(
    page.getByRole("status").filter({ hasText: t("de", "functions.saved") }),
  ).toHaveCount(1);
  expect(await db.ticket.count({ where: { roomId: room.id } })).toBe(1);
});

test("the phone report says the session has ended and keeps what was typed", async ({
  page,
  baseURL,
}) => {
  const { room, picture } = await hall("phone session");
  await page.context().addCookies([
    { name: "locale", value: "de", url: baseURL! },
    { name: "view", value: "mobile", url: baseURL! },
  ]);
  await page.setViewportSize({ width: 390, height: 844 });
  await openSettled(page, "/m/tickets/new");
  await page.getByRole("combobox").first().selectOption(room.id);
  await page.getByRole("radio", { name: picture.name, exact: true }).check();
  await limitedChoice(page).check();
  await noteField(page).fill("Synthetic note that must stay");

  await page.context().clearCookies({ name: /session/ });
  await submit(page).click();
  await expect(
    page.getByRole("alert").filter({ hasText: t("de", "functions.signedOut") }),
  ).toBeVisible();
  await expect(noteField(page)).toHaveValue("Synthetic note that must stay");
  expect(await db.ticket.count({ where: { roomId: room.id } })).toBe(0);
});

for (const [what, held] of [
  ["save", "/m/tickets/new"],
  ["photo upload", "/attachments/upload"],
] as const) {
  test(`no other report can be opened while a ${what} is still running`, async ({
    page,
    baseURL,
  }) => {
    const { room, picture } = await hall(`slow ${what}`);
    const sound = await db.roomFunction.findUniqueOrThrow({ where: { systemKey: "sound" } });
    const kind = await db.equipmentKind.findFirstOrThrow({ where: { systemKey: "microphone" } });
    await db.equipment.create({
      data: {
        roomId: room.id,
        kindId: kind.id,
        category: categoryForKind(kind.systemKey),
        name: "Synthetic microphone",
      },
    });
    await desktop(page, baseURL!);
    await openSettled(page, `/rooms/${room.slug}`);
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.route(
      (url) => url.pathname.startsWith(held),
      async (route) => {
        if (route.request().method() === "POST") await gate;
        await route.continue();
      },
    );
    await trigger(page, picture.name).click();
    await limitedChoice(page).check();
    await page.getByRole("form").locator('input[type="file"]').setInputFiles(photo);
    const sent = page.waitForRequest(
      (request) => request.method() === "POST" && request.url().includes(held),
    );
    await submit(page).click();
    await sent;

    await expect(trigger(page, sound.name)).toBeDisabled();
    await expect(
      page.getByRole("button", { name: t("de", "functions.report"), exact: true }),
    ).toBeDisabled();
    release();
    await expect(trigger(page, picture.name)).toBeFocused();
    await expect(trigger(page, sound.name)).toBeEnabled();
  });
}

test("a half-written report does not travel to another hall", async ({ page, baseURL }) => {
  const first = await hall("first of two");
  const second = await hall("second of two");
  await desktop(page, baseURL!);
  await openSettled(page, `/rooms/${first.room.slug}`);
  await page.getByRole("button", { name: t("de", "functions.report"), exact: true }).click();
  await noteField(page).fill("Synthetic note for the first hall");
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: t("de", "command.label") });
  await palette.getByRole("combobox").fill(second.room.name);
  await palette.getByRole("option", { name: new RegExp(`^${second.room.name}`) }).click();
  await expect(page).toHaveURL(new RegExp(`/rooms/${second.room.slug}$`));
  await expect(page.getByRole("heading", { level: 1 })).toContainText(second.room.name);
  await expect(page.getByRole("form")).toHaveCount(0);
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
