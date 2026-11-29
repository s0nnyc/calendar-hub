import { readFileSync } from "node:fs";
import { test, expect } from "@playwright/test";

const config = Object.fromEntries(readFileSync(new URL("../../data/demo.env", import.meta.url), "utf8")
  .split(/\r?\n/).filter(line => line && !line.startsWith("#")).map(line => {
    const index = line.indexOf("=");
    return [line.slice(0, index), line.slice(index + 1)];
  }));

async function login(page) {
  await page.getByLabel("Username").fill(config.ADMIN_USERNAME);
  await page.getByLabel("Password").fill(config.ADMIN_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

test("session and calendar failures are visible and retry recovers", async ({ page }) => {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/api/auth/me", route => route.fulfill({ status: 503, json: { detail: "Temporarily unavailable" } }));
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText("Could not check your session");
  await page.unroute("**/api/auth/me");
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await page.route("**/api/events?*", route => route.fulfill({ status: 503, json: { detail: "Temporarily unavailable" } }));
  await login(page);
  await expect(page.getByRole("alert")).toContainText("Could not refresh the calendar");
  await page.unroute("**/api/events?*");
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.locator(".timeline-event").filter({ hasText: "Studio planning" })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("save and logout failures keep state and show actionable errors", async ({ page }) => {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/");
  await login(page);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const row = page.locator(".source-row").filter({ has: page.locator('input[value="Studio"]') });
  await page.route("**/api/sources/studio", route => route.fulfill({ status: 503, json: { detail: "Try again later" } }));
  await row.getByRole("button", { name: "Save", exact: true }).click();
  await expect(row.getByRole("alert")).toContainText("Could not save source");
  await page.unroute("**/api/sources/studio");
  await row.getByRole("button", { name: "Save", exact: true }).click();
  await expect(row.getByRole("alert")).toHaveCount(0);
  await page.route("**/api/auth/logout", route => route.abort("failed"));
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Could not sign out");
  await expect(page.locator(".timeline-event").filter({ hasText: "Studio planning" })).toBeVisible();
  await page.unroute("**/api/auth/logout");
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test("late responses cannot overwrite a newly selected calendar day", async ({ page }) => {
  let releaseOld;
  const hold = new Promise(resolve => { releaseOld = resolve; });
  let oldStarted;
  const started = new Promise(resolve => { oldStarted = resolve; });
  let oldFinished;
  const finished = new Promise(resolve => { oldFinished = resolve; });
  let count = 0;
  await page.route("**/api/events?*", async route => {
    const number = ++count;
    const start = Date.parse(new URL(route.request().url()).searchParams.get("start"));
    if (number === 1) {
      oldStarted();
      await hold;
    }
    const event = { id: String(number), sourceSlug: "studio", sourceDisplayName: "Studio", sourceColor: "#16a34a",
      title: number === 1 ? "Outdated response" : "Current day response",
      startsAt: new Date(start + 9 * 3600000).toISOString(), endsAt: new Date(start + 10 * 3600000).toISOString() };
    try {
      await route.fulfill({ json: [event] });
    } catch (error) {
      // Aborting the previous date's fetch is expected during navigation.
      if (number !== 1) throw error;
    } finally {
      if (number === 1) oldFinished();
    }
  });
  await page.goto("/");
  await login(page);
  await started;
  await page.locator(".mini-cell:not(.active)").first().click();
  await expect(page.locator(".timeline-event").filter({ hasText: "Current day response" })).toBeVisible();
  releaseOld();
  await finished;
  await expect(page.locator(".timeline-event").filter({ hasText: "Current day response" })).toBeVisible();
  await expect(page.locator(".timeline-event").filter({ hasText: "Outdated response" })).toHaveCount(0);
});
