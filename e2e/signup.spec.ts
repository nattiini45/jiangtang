import { createHash, randomBytes } from "node:crypto";
import { AxeBuilder } from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { runPrefix } from "./run";
import { signupPolicySetting } from "~/domains/auth/signup-policy.server";
import { readMailSettings, saveSmtp } from "~/domains/mail/mail.server";
import { db } from "~/lib/db.server";
import { updateSettings } from "~/lib/settings.server";

const RUN = runPrefix();
const DOMAIN = "signup-e2e.example.test";
const mine = { email: { endsWith: `@${DOMAIN}` } };
const actor = { name: "e2e sign-up" };
const address = (id: string) => `${RUN}${id}@${DOMAIN}`;
const personName = (n: number) => `Person ${String(n).padStart(3, "0")}`;

test.beforeAll(async () => {
  await saveSmtp(actor, {
    host: "mail.example.test",
    port: 587,
    tls: "starttls",
    from: "sender@example.test",
    username: "",
    password: "",
    enabled: true,
    clearPassword: false,
  });
  const { config } = await readMailSettings();
  await db.mailDelivery.create({
    data: {
      kind: "test",
      recipient: address("smtp-test"),
      revision: config!.revision,
      status: "sent",
      expiresAt: new Date(Date.now() + 86_400_000),
      finishedAt: new Date(),
    },
  });
  await updateSettings(actor, (write) =>
    write.set(signupPolicySetting, {
      mode: "request",
      domains: [DOMAIN],
      defaultRole: "MEMBER",
      neverAdmin: false,
    }),
  );
});

test.afterAll(async () => {
  // Confirming a request notifies every admin, and unread ones would show up in later specs.
  const requests = await db.accessRequest.findMany({ where: mine, select: { id: true } });
  await db.notification.deleteMany({
    where: { entityId: { in: [...requests.map((row) => row.id), address("badge")] } },
  });
  await db.accessRequest.deleteMany({ where: mine });
  await db.invitation.deleteMany({ where: mine });
  await db.mailDelivery.deleteMany({ where: { recipient: { endsWith: `@${DOMAIN}` } } });
  await db.setting.deleteMany({ where: { key: { in: ["smtp", signupPolicySetting.key] } } });
  await db.$disconnect();
});

/** Confirmed requests in a fixed order, named Person 001 upwards. */
async function seedQueue(count: number) {
  await db.accessRequest.deleteMany({ where: mine });
  await db.invitation.deleteMany({ where: mine });
  await db.accessRequest.createMany({
    data: Array.from({ length: count }, (_, i) => ({
      email: address(`p${i + 1}`),
      name: personName(i + 1),
      note: i === 0 ? "Synthetic note for the first person in the queue." : null,
      expiresAt: new Date(Date.UTC(2026, 0, 2)),
      verifiedAt: new Date(Date.UTC(2026, 0, 1, 0, i)),
    })),
  });
}

/** A request whose confirmation link has not been used yet. */
async function seedLink(id: string) {
  const token = randomBytes(24).toString("hex");
  await db.accessRequest.create({
    data: {
      email: address(`${id}-${token.slice(0, 8)}`),
      name: "Synthetic Applicant",
      tokenHash: createHash("sha256").update(token).digest("hex"),
      expiresAt: new Date(Date.now() + 86_400_000),
    },
  });
  return `/request-access/verify/${token}`;
}

/** The header badge is part of the screen an admin reaches from a notification. */
async function seedUnreadNotification() {
  const admin = await db.user.findUniqueOrThrow({ where: { email: process.env.ADMIN_EMAIL } });
  await db.notification.create({
    data: {
      userId: admin.id,
      type: "ACCESS_REQUESTED",
      entityType: "accessRequest",
      entityId: address("badge"),
      data: { title: "Synthetic Applicant", email: address("badge") },
    },
  });
}

async function openQueue(page: Page, path = "/admin/sign-up") {
  await page.goto(path);
  await page.waitForSelector("html[data-hydrated]");
  return page.getByRole("region", { name: /Wartet auf Freigabe/ });
}

async function decide(page: Page, button: string) {
  await page.getByRole("button", { name: button }).focus();
  await page.keyboard.press("Enter");
}

test("focus moves to the next request after a decision, and the result is announced", async ({
  page,
}) => {
  await seedQueue(3);
  const queue = await openQueue(page);
  const announcement = queue.getByRole("status");
  const row = (n: number) => queue.getByRole("listitem").filter({ hasText: personName(n) });
  await expect(announcement).toHaveCount(1);
  await expect(announcement).toHaveText("");

  await decide(page, `Anfrage von ${personName(1)} freigeben`);
  await expect(row(2)).toBeFocused();
  await expect(announcement).toHaveText(
    `Anfrage von ${personName(1)}: Freigegeben. Die Person bekommt eine Einladung per E-Mail.`,
  );

  await decide(page, `Anfrage von ${personName(3)} ablehnen`);
  await expect(row(2)).toBeFocused();
  await expect(announcement).toHaveText(`Anfrage von ${personName(3)}: Abgelehnt.`);

  await decide(page, `Anfrage von ${personName(2)} ablehnen`);
  await expect(queue.getByRole("heading", { name: /Wartet auf Freigabe/ })).toBeFocused();
  await expect(announcement).toHaveText(`Anfrage von ${personName(2)}: Abgelehnt.`);
});

test("a request someone else has already decided leaves the queue, and focus moves on", async ({
  page,
}) => {
  await seedQueue(2);
  // Without live updates the page keeps showing the request after it has been decided elsewhere.
  await page.route("**/api/realtime", (route) => route.abort());
  const queue = await openQueue(page);
  await db.accessRequest.updateMany({
    where: { email: address("p1") },
    data: { declinedAt: new Date() },
  });
  await decide(page, `Anfrage von ${personName(1)} ablehnen`);
  await expect(queue.getByRole("alert")).toHaveText("Über diese Anfrage wurde schon entschieden.");
  await expect(queue.getByRole("listitem")).toHaveCount(1);
  await expect(queue.getByRole("listitem").filter({ hasText: personName(2) })).toBeFocused();
});

test("a long queue is paged and keeps the page across decisions", async ({ page }) => {
  await seedQueue(101);
  const queue = await openQueue(page);
  const heading = queue.getByRole("heading", { name: /Wartet auf Freigabe/ });
  const rows = queue.getByRole("listitem");
  await expect(rows).toHaveCount(50);
  await expect(heading).toContainText("101");
  await expect(queue.getByText("1–50 von 101")).toBeVisible();
  await expect(queue.getByRole("button", { name: "Vorherige Anfragen" })).toBeDisabled();

  await queue.getByRole("link", { name: "Weitere Anfragen" }).click();
  await expect(queue.getByText("51–100 von 101")).toBeVisible();
  await expect(heading).toBeFocused();
  await expect(rows.first()).toContainText(personName(51));

  await decide(page, `Anfrage von ${personName(51)} ablehnen`);
  await expect(queue.getByText("51–100 von 100")).toBeVisible();
  await expect(rows.first()).toContainText(personName(52));
  await expect(rows.first()).toBeFocused();

  await seedQueue(51);
  await openQueue(page, "/admin/sign-up?page=2");
  await expect(rows).toHaveCount(1);
  await decide(page, `Anfrage von ${personName(51)} ablehnen`);
  await expect(rows).toHaveCount(50);
  await expect(rows.last()).toBeFocused();
  await expect(queue.getByRole("link", { name: "Weitere Anfragen" })).toHaveCount(0);

  await openQueue(page, "/admin/sign-up?page=nonsense");
  await expect(rows.first()).toContainText(personName(1));
});

test.describe("signed out", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("a confirmation link opened again says the address is already confirmed", async ({
    page,
  }) => {
    const path = await seedLink("again");
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: "Adresse bestätigen" }).click();
    await expect(page.getByRole("status")).toContainText("Bestätigt.");

    await page.goto(path);
    await expect(page.getByText("Diese Adresse ist schon bestätigt.")).toBeVisible();
    await expect(page.getByText("Wird deine Anfrage freigegeben")).toBeVisible();
    await expect(page.getByRole("button", { name: "Adresse bestätigen" })).toHaveCount(0);

    await page.goto(`/request-access/verify/${"0".repeat(48)}`);
    await page.waitForLoadState("networkidle");
    await expect(page.getByText("schon bestätigt")).toHaveCount(0);
    await page.getByRole("button", { name: "Adresse bestätigen" }).click();
    await expect(page.getByRole("status")).toHaveText(
      "Dieser Bestätigungslink ist ungültig oder abgelaufen.",
    );
  });

  test("the request form words its answer for the person", async ({ page }) => {
    await page.goto("/request-access");
    await page.waitForLoadState("networkidle");
    await page.getByLabel("Name").fill("Synthetic Applicant");
    await page.getByLabel("E-Mail-Adresse").fill(address("wording"));
    await page.getByRole("button", { name: "Anfrage senden" }).click();
    await expect(page.getByRole("status")).toContainText(
      "Wenn du mit dieser Adresse Zugang anfragen kannst",
    );
  });

  test.describe("without JavaScript", () => {
    test.use({ javaScriptEnabled: false });

    test("the confirmation button still works", async ({ page }) => {
      const path = await seedLink("nojs");
      await page.goto(path);
      await page.getByRole("button", { name: "Adresse bestätigen" }).click();
      await expect(page.getByRole("status")).toContainText("Bestätigt.");
    });
  });
});

const VIEWPORTS = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };
const SCREENS = ["admin", "request", "confirm", "confirmed"] as const;

for (const screen of SCREENS) {
  for (const locale of ["de", "en"] as const) {
    test.describe(`axe: ${screen} [${locale}]`, () => {
      if (screen !== "admin") test.use({ storageState: { cookies: [], origins: [] } });

      test("no violations in either theme, width or density", async ({ page, baseURL }) => {
        let path = "/admin/sign-up";
        if (screen === "admin") {
          await seedQueue(51);
          await seedUnreadNotification();
        }
        if (screen === "request") path = "/request-access";
        if (screen === "confirm" || screen === "confirmed") path = await seedLink(`axe${locale}`);
        if (screen === "confirmed") {
          await db.accessRequest.updateMany({
            where: {
              tokenHash: createHash("sha256").update(path.split("/").at(-1)!).digest("hex"),
            },
            data: { verifiedAt: new Date() },
          });
        }
        for (const theme of ["light", "dark"] as const) {
          for (const [width, viewport] of Object.entries(VIEWPORTS)) {
            for (const density of ["comfortable", "compact"] as const) {
              await page.context().addCookies(
                Object.entries({ locale, theme, density }).map(([name, value]) => ({
                  name,
                  value,
                  url: baseURL!,
                })),
              );
              await page.setViewportSize(viewport);
              await page.goto(path);
              await page.waitForLoadState("networkidle");
              const html = page.locator("html");
              await expect(html).toHaveAttribute("lang", locale);
              await expect(html).toHaveAttribute("data-theme", theme);
              await expect(html).toHaveAttribute("data-density", density);
              const { violations } = await new AxeBuilder({ page })
                .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
                .analyze();
              expect
                .soft(
                  violations.map(
                    (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`,
                  ),
                  `${theme} ${width} ${density}`,
                )
                .toEqual([]);
            }
          }
        }
      });
    });
  }
}
