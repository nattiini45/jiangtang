import { expect, test, type Page } from "@playwright/test";
import { db } from "~/lib/db.server";
import { t } from "~/i18n";
import { categoryForKind } from "~/lib/equipment-kinds/kinds.server";
import { emitChange } from "~/lib/realtime/emit.server";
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

test.afterAll(async () => {
  const tickets = { roomId: { in: roomIds } };
  await db.attachment.deleteMany({ where: { ticket: tickets } });
  await db.ticket.deleteMany({ where: tickets });
  await db.equipment.deleteMany({ where: { roomId: { in: roomIds } } });
  await db.room.deleteMany({ where: { id: { in: roomIds } } });
  await db.user.deleteMany({ where: { id: { in: userIds } } });
  await db.$disconnect();
});

/** A hall with a projector and a microphone, so two functions can be reported. */
async function hall(suffix: string) {
  const name = `${runPrefix()}report ${suffix}`;
  const room = await db.room.create({ data: { name, slug: name.replaceAll(" ", "-") } });
  roomIds.push(room.id);
  for (const systemKey of ["projector", "microphone"]) {
    const kind = await db.equipmentKind.findFirstOrThrow({ where: { systemKey } });
    await db.equipment.create({
      data: {
        roomId: room.id,
        kindId: kind.id,
        category: categoryForKind(kind.systemKey),
        name: `Synthetic ${systemKey}`,
      },
    });
  }
  const picture = await db.roomFunction.findUniqueOrThrow({ where: { systemKey: "picture" } });
  const sound = await db.roomFunction.findUniqueOrThrow({ where: { systemKey: "sound" } });
  return { room, picture, sound };
}

async function secondAccount() {
  const admin = await db.user.findUniqueOrThrow({
    where: { email: process.env.ADMIN_EMAIL },
    include: { accounts: { where: { providerId: "credential" } } },
  });
  const email = `${runPrefix()}${userIds.length}@example.test`.toLowerCase().replaceAll(" ", "-");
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

const signOut = (page: Page) => page.context().clearCookies({ name: /session/ });

async function signIn(page: Page, baseURL: string, email: string) {
  await signOut(page);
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

/** Another person changes something; the page hears of it over the live stream. */
async function liveUpdate(page: Page) {
  const heard = page.waitForResponse(
    (response) =>
      response.url().includes(".data") || response.url().includes("/api/auth/get-session"),
  );
  await emitChange({ entityType: "ticket", id: "synthetic", op: "updated" });
  await heard;
  await page.waitForTimeout(800);
}

type Surface = "desktop" | "phone";

const trigger = (page: Page, name: string) =>
  page.getByRole("button", { name: t("de", "functions.reportFor", { name }), exact: true });
const reportButton = (page: Page) =>
  page.getByRole("button", { name: t("de", "functions.report"), exact: true });
const submit = (page: Page) =>
  page.getByRole("button", { name: t("de", "mobile.entry.submit"), exact: true });
const retry = (page: Page) =>
  page.getByRole("button", { name: t("de", "mobile.entry.retry"), exact: true });
const noteField = (page: Page) => page.getByRole("textbox", { name: t("de", "functions.note") });
const signedOut = (page: Page) =>
  page.getByRole("alert").filter({ hasText: t("de", "functions.signedOut") });
const offline = (page: Page) =>
  page.getByRole("alert").filter({ hasText: t("de", "functions.offline") });
const photoFailed = (page: Page) =>
  page.getByRole("alert").filter({
    hasText: t("de", "mobile.entry.uploadFailed", { failed: 1, total: 1 }),
  });

/** A report filled in and ready to send, on either surface. */
async function draft(page: Page, baseURL: string, surface: Surface, suffix: string) {
  const data = await hall(`${suffix} ${surface}`);
  await page.context().addCookies([
    { name: "locale", value: "de", url: baseURL },
    { name: "view", value: surface === "phone" ? "mobile" : "desktop", url: baseURL },
  ]);
  if (surface === "phone") {
    await page.setViewportSize({ width: 390, height: 844 });
    await openSettled(page, "/m/tickets/new");
    await page.getByRole("combobox").first().selectOption(data.room.id);
    await page.getByRole("radio", { name: data.picture.name, exact: true }).check();
  } else {
    await page.setViewportSize({ width: 1280, height: 900 });
    await openSettled(page, `/rooms/${data.room.slug}`);
    await trigger(page, data.picture.name).click();
  }
  await page.getByRole("radio", { name: t("de", "functions.state.LIMITED"), exact: true }).check();
  await noteField(page).fill("Synthetic first note");
  return data;
}

const attach = (page: Page) =>
  page.getByRole("form").locator('input[type="file"]').setInputFiles(photo);
const tickets = (roomId: string) =>
  db.ticket.findMany({ where: { roomId }, include: { attachments: true } });

/** Holds POSTs under `path` until the returned function is called. */
async function hold(page: Page, path: string, then: "continue" | "abort" = "continue") {
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    (url) => url.pathname.startsWith(path),
    async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      await gate;
      await (then === "abort" ? route.abort() : route.continue());
    },
  );
  return release;
}

async function sendAndAwait(page: Page, path: string) {
  const sent = page.waitForRequest(
    (request) => request.method() === "POST" && request.url().includes(path),
  );
  await submit(page).click();
  await sent;
}

test("the desktop report keeps what was typed while signed out or signed in as someone else", async ({
  page,
  baseURL,
}) => {
  const other = await secondAccount();
  const { room } = await draft(page, baseURL!, "desktop", "session");

  await signOut(page);
  await submit(page).click();
  await expect(signedOut(page)).toBeVisible();
  await expect(noteField(page)).toHaveValue("Synthetic first note");

  await signIn(page, baseURL!, other);
  await submit(page).click();
  await expect(signedOut(page)).toBeVisible();
  await expect(noteField(page)).toHaveValue("Synthetic first note");
  expect(await tickets(room.id)).toHaveLength(0);

  await signIn(page, baseURL!, process.env.ADMIN_EMAIL!);
  await submit(page).click();
  await expect(
    page.getByRole("status").filter({ hasText: t("de", "functions.saved") }),
  ).toHaveCount(1);
  expect(await tickets(room.id)).toHaveLength(1);
});

test("the phone report stays with the account that opened it", async ({ page, baseURL }) => {
  const other = await secondAccount();
  const { room } = await draft(page, baseURL!, "phone", "second account");
  await signIn(page, baseURL!, other);
  await liveUpdate(page);
  await submit(page).click();
  await expect(signedOut(page)).toBeVisible();
  expect(await tickets(room.id)).toHaveLength(0);
});

for (const surface of ["desktop", "phone"] as const) {
  test(`the ${surface} report says the session has ended and survives a live update`, async ({
    page,
    baseURL,
  }) => {
    const { room } = await draft(page, baseURL!, surface, "expired");
    await signOut(page);
    await liveUpdate(page);
    await expect(noteField(page)).toHaveValue("Synthetic first note");
    await submit(page).click();
    await expect(signedOut(page)).toBeVisible();
    await expect(noteField(page)).toHaveValue("Synthetic first note");
    expect(await tickets(room.id)).toHaveLength(0);
  });

  test(`the ${surface} report does not swallow an edit made after a lost answer`, async ({
    page,
    baseURL,
  }) => {
    const { room } = await draft(page, baseURL!, surface, "lost answer");
    await page.route(
      (url) => url.pathname.startsWith("/m/tickets/new"),
      async (route) => {
        if (route.request().method() !== "POST") return route.continue();
        await route.fetch();
        await route.abort();
      },
      { times: 1 },
    );
    await submit(page).click();
    await expect(offline(page)).toBeVisible();
    await noteField(page).fill("Synthetic second note");
    await submit(page).click();
    await expect
      .poll(async () => (await tickets(room.id)).map((ticket) => ticket.description).sort())
      .toEqual(["Synthetic first note", "Synthetic second note"]);
  });
}

for (const [what, path] of [
  ["save", "/m/tickets/new"],
  ["photo upload", "/attachments/upload"],
] as const) {
  test(`no other report can be opened while a ${what} is still running`, async ({
    page,
    baseURL,
  }) => {
    const { picture, sound } = await draft(page, baseURL!, "desktop", `slow ${what}`);
    const release = await hold(page, path);
    await attach(page);
    await sendAndAwait(page, path);

    await expect(trigger(page, sound.name)).toBeDisabled();
    await expect(reportButton(page)).toBeDisabled();
    release();
    await expect(trigger(page, picture.name)).toBeFocused();
    await expect(trigger(page, sound.name)).toBeEnabled();
  });
}

test("a slow upload does not pull the focus back from somewhere else", async ({
  page,
  baseURL,
}) => {
  const { sound } = await draft(page, baseURL!, "desktop", "focus elsewhere");
  const release = await hold(page, "/attachments/upload");
  await attach(page);
  await sendAndAwait(page, "/attachments/upload");
  const elsewhere = page.locator('a[href="/inventory"]').first();
  await elsewhere.focus();
  release();
  await expect(trigger(page, sound.name)).toBeEnabled();
  await expect(page.getByRole("form")).toHaveCount(0);
  await expect(elsewhere).toBeFocused();
});

test("a photo that did not arrive stays until it is retried or given up", async ({
  page,
  baseURL,
}) => {
  const { room, picture, sound } = await draft(page, baseURL!, "desktop", "failed photo");
  await page.route(
    (url) => url.pathname.startsWith("/attachments/upload"),
    (route) => route.abort(),
    { times: 1 },
  );
  await attach(page);
  await submit(page).click();
  await expect(photoFailed(page)).toBeVisible();
  await expect(retry(page)).toBeFocused();
  await expect(trigger(page, sound.name)).toBeDisabled();
  await retry(page).click();
  await expect(trigger(page, picture.name)).toBeFocused();
  await expect.poll(async () => (await tickets(room.id))[0].attachments.length).toBe(1);
});

test("a send that fails leaves the focus on the button that retries it", async ({
  page,
  baseURL,
}) => {
  await draft(page, baseURL!, "desktop", "focus after failure");
  await page.route(
    (url) => url.pathname.startsWith("/m/tickets/new"),
    (route) => route.abort(),
  );
  await submit(page).click();
  await expect(offline(page)).toBeVisible();
  await expect(submit(page)).toBeFocused();
});

test("a connection lost right after saving keeps the photo for a retry", async ({
  page,
  baseURL,
}) => {
  const { room } = await draft(page, baseURL!, "desktop", "dropped");
  await page.route(
    (url) => url.pathname.startsWith("/m/tickets/new"),
    async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      const response = await route.fetch();
      await page.context().setOffline(true);
      await route.fulfill({ response });
    },
  );
  await attach(page);
  await submit(page).click();
  await expect(photoFailed(page)).toBeVisible();
  await page.context().setOffline(false);
  await retry(page).click();
  await expect.poll(async () => (await tickets(room.id))[0].attachments.length).toBe(1);
});

test("a session ending before the photo arrives keeps the photo and says to sign in", async ({
  page,
  baseURL,
}) => {
  // A session of its own, so that ending it leaves the other specs signed in.
  await signIn(page, baseURL!, process.env.ADMIN_EMAIL!);
  const { room, picture } = await draft(page, baseURL!, "desktop", "late expiry");
  const cookie = (await page.context().cookies()).find((c) => c.name.includes("session_token"));
  await page.route(
    (url) => url.pathname.startsWith("/attachments/upload"),
    async (route) => {
      await db.session.deleteMany({
        where: { token: decodeURIComponent(cookie!.value).split(".")[0] },
      });
      await route.continue();
    },
    { times: 1 },
  );
  await attach(page);
  await submit(page).click();
  await expect(photoFailed(page)).toBeVisible();
  await expect(
    page.getByRole("link", { name: t("de", "mobile.capture.signInAction"), exact: true }),
  ).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/rooms/${room.slug}$`));
  await signIn(page, baseURL!, process.env.ADMIN_EMAIL!);
  await retry(page).click();
  await expect(trigger(page, picture.name)).toBeFocused();
  await expect.poll(async () => (await tickets(room.id))[0].attachments.length).toBe(1);
});

for (const arrives of [true, false]) {
  test(`leaving while a report is saving ${arrives ? "waits for it" : "stays when the photo fails"}`, async ({
    page,
    baseURL,
  }) => {
    const { room } = await draft(page, baseURL!, "desktop", `leaving ${arrives}`);
    const release = await hold(page, "/m/tickets/new");
    if (!arrives)
      await page.route(
        (url) => url.pathname.startsWith("/attachments/upload"),
        (route) => route.abort(),
      );
    await attach(page);
    await sendAndAwait(page, "/m/tickets/new");
    await page.locator('a[href="/inventory"]').first().click();
    await page.waitForTimeout(800);
    await expect(page).toHaveURL(new RegExp(`/rooms/${room.slug}$`));
    release();
    if (arrives) {
      await expect(page).toHaveURL(/\/inventory$/);
      expect((await tickets(room.id))[0].attachments).toHaveLength(1);
    } else {
      await expect(photoFailed(page)).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`/rooms/${room.slug}$`));
    }
  });
}

test("a half-written report does not travel to another hall", async ({ page, baseURL }) => {
  const second = await hall("second of two");
  await draft(page, baseURL!, "desktop", "first of two");
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: t("de", "command.label") });
  await palette.getByRole("combobox").fill(second.room.name);
  await palette.getByRole("option", { name: new RegExp(`^${second.room.name}`) }).click();
  await expect(page).toHaveURL(new RegExp(`/rooms/${second.room.slug}$`));
  await expect(page.getByRole("heading", { level: 1 })).toContainText(second.room.name);
  await expect(page.getByRole("form")).toHaveCount(0);
});
