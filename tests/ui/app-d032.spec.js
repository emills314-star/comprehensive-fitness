// D-032: Strong Coach (/app/) never touches the old app's data. Seed the old IndexedDB record
// (comprehensive-fitness / state / app-data) and un-prefixed localStorage keys, use the new app end to end
// (import, log and finish a workout, export a backup, clear this app's data), then check both are byte-identical.
// Synthetic data only.

const { test, expect } = require("@playwright/test");
const path = require("path");

const FIXTURE = path.join(__dirname, "..", "fixtures", "app", "strong-synthetic.csv");
// A same-origin page that runs no app code: seeding and reading happen here.
const NEUTRAL = "/app/icons/icon-192.png";

test.use({ channel: "chrome", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
test.beforeEach(({}, info) => { test.skip(info.project.name !== "mobile", "Strong Coach UI specs run in the mobile project"); });

const OLD_RECORD = {
  schemaVersion: 7,
  savedAt: "2026-07-01T10:00:00.000Z",
  workouts: [{ id: "old-w1", date: "2026-06-30", name: "Synthetic Old Upper", exercises: [{ name: "Bench Press", sets: [{ weight: 135, reps: 8 }] }] }],
  settings: { units: "lb", theme: "light" },
  note: "synthetic fixture: unicode “quotes” ✓ and numbers 1.25"
};
const OLD_LOCAL = {
  "comprehensive-fitness-active-draft": JSON.stringify({ id: "old-draft", startedAt: "2026-07-01T09:00:00.000Z" }),
  "cf-theme": "dark",
  "rest-timer": "90",
  "scx-not-ours": "keep me" // starts with "sc" but not "sc:", so it is not this app's key
};

async function seedOld(page) {
  await page.goto(NEUTRAL);
  await page.evaluate(async ({ record, local }) => {
    await new Promise((resolve, reject) => {
      const req = indexedDB.open("comprehensive-fitness", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("state");
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction("state", "readwrite");
        tx.objectStore("state").put(record, "app-data");
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => reject(tx.error);
      };
    });
    for (const [k, v] of Object.entries(local)) localStorage.setItem(k, v);
  }, { record: OLD_RECORD, local: OLD_LOCAL });
}

async function snapshotOld(page) {
  await page.goto(NEUTRAL);
  return page.evaluate(async () => {
    const record = await new Promise((resolve, reject) => {
      const req = indexedDB.open("comprehensive-fitness");
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("state")) { db.close(); resolve(null); return; }
        const get = db.transaction("state").objectStore("state").get("app-data");
        get.onsuccess = () => { db.close(); resolve(get.result === undefined ? null : get.result); };
        get.onerror = () => reject(get.error);
      };
    });
    const local = {};
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (!k.startsWith("sc:")) local[k] = localStorage.getItem(k); }
    const dbs = indexedDB.databases ? (await indexedDB.databases()).map((d) => d.name).sort() : null;
    return { record: JSON.stringify(record), local: JSON.stringify(Object.keys(local).sort().map((k) => [k, local[k]])), dbs };
  });
}

test("D-032: the new app leaves the old app's record and keys byte-identical", async ({ page }) => {
  test.setTimeout(120_000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text() + " @ " + (m.location().url || "")); });

  await seedOld(page);
  const before = await snapshotOld(page);
  expect(JSON.parse(before.record)).toEqual(OLD_RECORD);

  await page.goto("/app/index.html?test=1");
  const sheet = page.locator(".modal[role=dialog]");

  // import from Strong (no unit in the file: choose lb), skip template suggestions
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Import from Strong" }).first().click();
  await (await chooser).setFiles(FIXTURE);
  await sheet.getByRole("button", { name: "Pounds (lb)" }).click();
  await sheet.getByRole("button", { name: "Import", exact: true }).click();
  await sheet.getByRole("button", { name: "Not now" }).click();
  expect((await page.evaluate(() => window.__SC_TEST__.state)).workouts).toHaveLength(30);

  // log and finish a workout
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await page.getByRole("button", { name: /Empty workout/ }).click();
  await page.locator('.wk-foot [data-act="picker"]').click();
  await page.locator('[data-key="pickq"]').fill("Bench Press (Barbell)");
  await sheet.locator('[data-act="pick"]').first().click();
  const d = await page.evaluate(() => window.__SC_TEST__.draft);
  const row = d.exercises[0].rows.find((r) => r.type === "N");
  await page.locator(`[data-key="${row.id}:load"]`).fill("135");
  await page.locator(`[data-key="${row.id}:reps"]`).fill("8");
  await page.locator(`[data-act="check"][data-id="${row.id}"]`).click();
  await page.locator('.sh-bar [data-act="finish"]').click();
  if (await sheet.getByRole("button", { name: "Finish anyway" }).count()) await sheet.getByRole("button", { name: "Finish anyway" }).click();
  await expect(page.locator(".finish")).toContainText("Workout done");
  if (await page.getByRole("button", { name: "Not now" }).count()) await page.getByRole("button", { name: "Not now" }).click();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  expect((await page.evaluate(() => window.__SC_TEST__.state)).workouts).toHaveLength(31);

  // export a backup (download)
  await page.getByRole("button", { name: "Coach", exact: true }).click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: /Export backup/ }).click();
  await expect(sheet).toContainText("Export backup");
  const download = page.waitForEvent("download");
  await sheet.getByRole("button", { name: /Download file/ }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^strong-coach-backup-\d{4}-\d{2}-\d{2}\.json$/);
  // the backup text was never put into the page
  expect(await page.locator("#app").innerHTML()).not.toContain("strong-coach-backup\"");

  // clear this app's data
  await page.getByRole("button", { name: /Clear this app’s data/ }).click();
  await sheet.getByRole("button", { name: "Clear this app’s data" }).click();
  await expect(page.locator(".toast")).toContainText("cleared");
  await expect(page.getByText("Bring your workouts over from a Strong export")).toBeVisible();
  const scKeys = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("sc:")).sort());
  expect(scKeys).toEqual(["sc:gen", "sc:owner"]); // the clear generation and the running page's id (no data)

  const after = await snapshotOld(page);
  expect(after.record).toBe(before.record);
  expect(after.local).toBe(before.local);
  if (after.dbs) expect(after.dbs).toContain("comprehensive-fitness");
  // the neutral PNG page asks for /favicon.ico, which the repo does not have
  expect(errors.filter((e) => !/\/favicon\.ico$/.test(e))).toEqual([]);
});
