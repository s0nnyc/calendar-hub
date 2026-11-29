import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test, expect } from "@playwright/test";

const config = Object.fromEntries(readFileSync(new URL("../../data/demo.env", import.meta.url), "utf8")
  .split(/\r?\n/).filter(line => line && !line.startsWith("#")).map(line => {
    const index = line.indexOf("=");
    return [line.slice(0, index), line.slice(index + 1)];
  }));

test("login, combined calendar, details, source settings and snapshot update", async ({ page }, testInfo) => {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/");
  await page.getByLabel("Username").fill(config.ADMIN_USERNAME);
  await page.getByLabel("Password").fill(config.ADMIN_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const studio = page.locator(".timeline-event").filter({ hasText: "Studio planning" });
  const review = page.locator(".timeline-event").filter({ hasText: "Project Atlas review" });
  await expect(studio).toBeVisible();
  await expect(review).toBeVisible();
  await expect(page.getByRole("button", { name: "Atlas demo milestone", exact: true })).toBeVisible();
  await page.screenshot({ path: fileURLToPath(new URL(`../../data/demo-${testInfo.project.name}.png`, import.meta.url)), fullPage: true });
  await studio.click();
  await expect(page.locator(".detail-panel")).toContainText("Studio team");
  await expect(page.locator(".detail-panel .join-link")).toHaveAttribute("href", "https://example.com/demo/studio");
  await page.getByRole("button", { name: "Close", exact: true }).click();

  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const sourceRow = page.locator(".source-row").filter({ has: page.locator('input[value="Client projects"]') });
  await expect(sourceRow).toContainText("Events: 17");
  try {
    await sourceRow.getByRole("checkbox").uncheck();
    await sourceRow.getByRole("button", { name: "Save", exact: true }).click();
    await expect(review).toHaveCount(0);
  } finally {
    // Keep the demo useful even if an assertion fails halfway through.
    await page.request.patch("/api/sources/client-projects", { data: { enabled: true } });
  }
  await page.reload();
  await expect(review).toBeVisible();

  // Rebuild the complete synthetic source window before replacing its snapshot.
  const range = await page.evaluate(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const start = new Date(today);
    start.setDate(start.getDate() - 1);
    const end = new Date(today);
    end.setDate(end.getDate() + 7);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);
    return { start: start.toISOString(), end: end.toISOString(), today: today.toISOString(), tomorrow: tomorrow.toISOString() };
  });
  const baseline = await page.request.get("/api/events", { params: { start: range.start, end: range.end } });
  expect(baseline.ok()).toBeTruthy();
  const events = (await baseline.json()).filter(event => event.sourceSlug === "studio");
  const payload = {
    schemaVersion: 1, source: { type: "outlook-web", displayName: "Studio" },
    window: { start: range.start, end: range.end },
    generatedAt: new Date().toISOString(),
    events: events.map(event => ({
      id: event.id, subject: event.title, start: event.startsAt, end: event.endsAt,
      description: event.description, location: event.location, organizer: event.organizerName,
      joinUrl: event.joinUrl, isAllDay: event.isAllDay
    }))
  };
  expect(payload.events.length).toBe(16);
  const original = structuredClone(payload);
  const target = payload.events.find(event => event.subject === "Studio planning"
    && Date.parse(event.start) >= Date.parse(range.today) && Date.parse(event.start) < Date.parse(range.tomorrow));
  expect(target).toBeTruthy();
  target.subject = "Studio UI update";
  target.start = new Date(Date.parse(target.start) + 30 * 60000).toISOString();
  target.end = new Date(Date.parse(target.end) + 30 * 60000).toISOString();
  const upload = data => page.request.post("/api/sources/studio/snapshots", {
    headers: { Authorization: `Bearer ${config.INITIAL_SOURCE_UPLOAD_TOKEN}` },
    data: { ...data, generatedAt: new Date().toISOString() }
  });
  try {
    expect((await upload(payload)).ok()).toBeTruthy();
    await page.reload();
    const movedEvent = page.locator(".timeline-event").filter({ hasText: "Studio UI update" });
    await expect(movedEvent).toBeVisible();
    await expect(movedEvent.locator(".timeline-event-time")).toContainText("09:30");
    await expect(studio).toHaveCount(0);
    await expect(review).toBeVisible();
  } finally {
    expect((await upload(original)).ok()).toBeTruthy();
  }
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});
