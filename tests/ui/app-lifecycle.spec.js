// Strong Coach (/app/) end to end on synthetic data only: first run, Strong import, templates, a full workout
// (typed and accepted sets, rest timer, add/delete set, add exercise, substitute, deload), reload mid-workout,
// Finish, History edit/delete with undo, the coach preview's blue numbers, the lift page, and 390 / 320 px.
// Also writes screenshots of every tab and sheet (light and dark) to artifacts/app-screens/.

const { test, expect } = require("@playwright/test");
const fs = require("fs");
const path = require("path");

const FIXTURE = path.join(__dirname, "..", "fixtures", "app", "strong-synthetic.csv");
const SHOTS = path.join(__dirname, "..", "..", "artifacts", "app-screens");
const URL = "/app/index.html?test=1";

test.use({ channel: "chrome", viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
test.beforeEach(({}, info) => { test.skip(info.project.name !== "mobile", "Strong Coach UI specs run in the mobile project"); });

function watch(page) {
  const errors = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

async function noBadText(page) {
  const text = await page.locator("#app").innerText();
  expect(text).not.toMatch(/\bundefined\b|\bNaN\b|\bInfinity\b|\[object /);
}

async function shot(page, name) {
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(SHOTS, name + ".png") });
}

const sheet = (page) => page.locator(".modal[role=dialog]");
const draft = (page) => page.evaluate(() => window.__SC_TEST__.draft);
const state = (page) => page.evaluate(() => window.__SC_TEST__.state);

async function importFixture(page) {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Import from Strong" }).first().click();
  await (await chooser).setFiles(FIXTURE);
  await expect(sheet(page)).toContainText("Which unit are the weights in?");
  await sheet(page).getByRole("button", { name: "Pounds (lb)" }).click();
  await expect(sheet(page)).toContainText("Import from Strong");
  await expect(sheet(page)).toContainText("Weights in lb");
}

test("Strong Coach lifecycle on synthetic data", async ({ page }) => {
  test.setTimeout(180_000);
  const errors = watch(page);
  await page.goto(URL);

  // ---- first run ----
  await expect(page.getByText("Bring your workouts over from a Strong export")).toBeVisible();
  await expect(page.getByRole("button", { name: "Start empty workout" })).toBeVisible();
  await shot(page, "01-welcome-light");
  await noBadText(page);

  // ---- import ----
  await importFixture(page);
  const newRow = sheet(page).locator(".setrow", { hasText: "New workouts" });
  await expect(newRow).toContainText("30");
  await shot(page, "02-import-preview-light");
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await expect(sheet(page)).toContainText("Create templates from your recent workouts");
  await expect(sheet(page).locator(".mi[role=checkbox]")).toHaveCount(4);
  await shot(page, "03-infer-templates-light");
  await page.getByRole("button", { name: /Create 4 templates/ }).click();
  await expect(page.locator(".tcard")).toHaveCount(4);
  let s = await state(page);
  expect(s.workouts).toHaveLength(30);
  expect(s.templates.map((t) => t.name).sort()).toEqual(["Lower A", "Lower B", "Upper A", "Upper B"]);
  expect(s.workouts.every((w) => w.unit === "lb")).toBe(true);

  // ---- re-import: everything identical ----
  await page.getByRole("button", { name: "Coach", exact: true }).click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await importFixture(page);
  await expect(sheet(page).locator(".setrow", { hasText: "Identical" })).toContainText("30");
  await expect(page.getByText("Nothing new to import.")).toBeVisible();
  await page.getByRole("button", { name: "Close", exact: true }).last().click();
  await page.getByRole("button", { name: "Back", exact: true }).click();

  // ---- Coach tab: plan card, start from the coach pick ----
  await page.getByRole("button", { name: "Coach", exact: true }).click();
  await expect(page.locator(".ppick").first()).toBeVisible();
  await shot(page, "04-coach-light");
  await noBadText(page);
  const startBtn = page.locator('.pc-head [data-act="start"], .hero [data-act="start"]').first();
  const tplName = (await startBtn.innerText()).replace(/^\s*Start\s+/, "").trim();
  await startBtn.click();
  await expect(page.locator(".sheet:not(.is-min) .sh-name")).toHaveText(tplName);
  await noBadText(page);
  await shot(page, "05-workout-light");

  // typed set: first working row of the first exercise
  let d = await draft(page);
  const ex0 = d.exercises[0];
  const work0 = ex0.rows.filter((r) => r.type === "N" || r.type === "F");
  const w1 = work0[0], w2 = work0[1];
  const load1 = page.locator(`[data-key="${w1.id}:load"]`), reps1 = page.locator(`[data-key="${w1.id}:reps"]`);
  const ph = await load1.getAttribute("placeholder");
  await load1.fill(ph || "100");
  await reps1.fill("6");
  await page.locator(`[data-act="check"][data-id="${w1.id}"]`).click();
  await expect(page.locator(".rest")).toBeVisible();
  d = await draft(page);
  let r1 = d.exercises[0].rows.find((r) => r.id === w1.id);
  expect(r1.done).toBe(true);
  expect(r1.provenance).toBe("typed");
  expect(r1.reps).toBe("6");
  // accepted set: tick without typing
  await page.locator(`[data-act="check"][data-id="${w2.id}"]`).click();
  d = await draft(page);
  const r2 = d.exercises[0].rows.find((r) => r.id === w2.id);
  expect(r2.done).toBe(true);
  expect(r2.provenance).toBe("accepted");

  // rest timer: +15 s moves the end
  const endsBefore = d.rest.endsAt;
  await page.getByRole("button", { name: "15 seconds more" }).first().click();
  d = await draft(page);
  expect(d.rest.endsAt).toBe(endsBefore + 15000);
  await shot(page, "06-rest-light");

  // add a set, then delete it from the set-type sheet (with undo)
  const before = d.exercises[0].rows.length;
  await page.locator(`[data-ex="${ex0.id}"] [data-act="addset"]`).click();
  d = await draft(page);
  expect(d.exercises[0].rows.length).toBe(before + 1);
  const added = d.exercises[0].rows[d.exercises[0].rows.length - 1];
  await page.locator(`[data-act="settype"][data-id="${added.id}"]`).click();
  await expect(sheet(page)).toContainText("Set type");
  await shot(page, "07-settype-light");
  await sheet(page).getByRole("button", { name: "Delete set" }).click();
  d = await draft(page);
  expect(d.exercises[0].rows.length).toBe(before);
  await expect(page.locator(".toast")).toContainText("Set deleted");

  // add an exercise from the picker
  await page.locator('.wk-foot [data-act="picker"]').click();
  await expect(sheet(page)).toContainText("Add exercise");
  await page.locator('[data-key="pickq"]').fill("Squat");
  await shot(page, "08-picker-light");
  await sheet(page).locator('[data-act="pick"]').first().click();
  d = await draft(page);
  expect(d.exercises[d.exercises.length - 1].name).toBe("Squat (Barbell)");
  // ... and one created from the picker (the Strong file's plank had no load-and-reps sets, so it is not in the catalog)
  await page.locator('.wk-foot [data-act="picker"]').click();
  await page.locator('[data-key="pickq"]').fill("Plank");
  await sheet(page).getByRole("button", { name: /Create exercise/ }).click();
  await expect(sheet(page)).toContainText("Create exercise");
  await expect(page.locator('[data-key="cxname"]')).toHaveValue("Plank");
  await sheet(page).getByRole("button", { name: "Bodyweight", exact: true }).click();
  await shot(page, "08b-create-exercise-light");
  await sheet(page).getByRole("button", { name: "Create exercise", exact: true }).click();
  d = await draft(page);
  expect(d.exercises[d.exercises.length - 1].name).toBe("Plank");
  expect((await state(page)).exercises.find((e) => e.name === "Plank").equipment).toBe("bodyweight");

  // substitute the second exercise (nothing done yet: replaced in place)
  const ex1 = d.exercises[1];
  await page.locator(`[data-act="exmenu"][data-id="${ex1.id}"]`).click();
  await expect(sheet(page)).toContainText(ex1.name);
  await shot(page, "09-exmenu-light");
  await sheet(page).getByRole("button", { name: /Substitute/ }).click();
  await expect(sheet(page)).toContainText("Substitute " + ex1.name);
  const subName = await sheet(page).locator('[data-act="pick"] b').first().innerText();
  await sheet(page).locator('[data-act="pick"]').first().click();
  d = await draft(page);
  expect(d.exercises[1].name).toBe(subName);
  expect(d.exercises[1].swappedFrom).toBe(ex1.name);

  // deload one exercise
  const ex2 = d.exercises[2];
  await page.locator(`[data-act="exmenu"][data-id="${ex2.id}"]`).click();
  await sheet(page).getByRole("button", { name: /Deload this exercise/ }).click();
  d = await draft(page);
  expect(d.exercises[2].deload).toBe(true);
  await expect(sheet(page).locator(".switch.on")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.locator(`[data-ex="${ex2.id}"] .ex-name .cpill`)).toContainText("Deload");
  await expect(page.locator(".toast")).toHaveCount(0, { timeout: 6000 });

  // workout menu, reorder sheet, rest picker
  await page.locator('[data-act="wmenu"]').click();
  await expect(sheet(page)).toContainText("Deload session");
  await shot(page, "10-wmenu-light");
  await sheet(page).getByRole("button", { name: /Reorder exercises/ }).click();
  await expect(sheet(page)).toContainText("Drag the handle");
  await shot(page, "11-reorder-light");
  await page.keyboard.press("Escape");
  await expect(sheet(page)).toHaveCount(0);
  await page.locator(`[data-act="rest-edit"][data-id="${w2.id}"]`).click();
  await expect(sheet(page)).toContainText("Rest after set 2");
  await shot(page, "12-rest-picker-light");
  await page.keyboard.press("Escape");

  // ---- reload mid-workout: draft and rest come back ----
  await page.evaluate(() => window.__SC_TEST__.flush());
  const restBefore = (await draft(page)).rest;
  expect(restBefore).toBeTruthy();
  await page.reload();
  await expect(page.locator(".sheet .sh-name")).toHaveText(tplName);
  d = await draft(page);
  expect(d.exercises[0].rows.find((r) => r.id === w1.id).done).toBe(true);
  expect(d.exercises[1].name).toBe(subName);
  expect(d.rest && d.rest.endsAt).toBe(restBefore.endsAt);
  await expect(page.locator(".rest")).toBeVisible();

  // ---- Finish ----
  await page.locator('.sh-bar [data-act="finish"]').click();
  await expect(sheet(page)).toContainText("not done");
  await sheet(page).getByRole("button", { name: "Finish anyway" }).click();
  await expect(page.locator(".finish")).toContainText("Workout done");
  await expect(page.locator(".finish")).toContainText("Every lift · next time");
  await expect(page.locator(".finish")).toContainText("Not done");
  await expect(page.locator(".finish")).toContainText("Update the template?");
  await noBadText(page);
  await shot(page, "13-finish-light");
  await page.getByRole("button", { name: "Keep as is" }).click();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  expect(await draft(page)).toBeNull();
  s = await state(page);
  expect(s.workouts).toHaveLength(31);

  // ---- History: card, edit, delete with undo ----
  await expect(page.locator(".hcard").first()).toContainText(tplName);
  await expect(page.locator(".hcard").first()).toContainText("today");
  await noBadText(page);
  await shot(page, "14-history-light");
  await page.locator('.hcard').first().locator('[data-act="hist-menu"]').click();
  await shot(page, "15-histmenu-light");
  await sheet(page).getByRole("button", { name: /Edit workout/ }).click();
  await expect(sheet(page)).toContainText("Edit " + tplName);
  const firstReps = sheet(page).locator('[data-key$=":reps"]').first();
  await firstReps.fill("7");
  await shot(page, "16-edit-light");
  await sheet(page).getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator(".toast")).toContainText("Workout updated");
  s = await state(page);
  const mine = s.workouts.find((w) => w.source === "app");
  expect(mine.editedAt).toBeTruthy();
  await page.locator('.hcard').first().locator('[data-act="hist-menu"]').click();
  await sheet(page).getByRole("button", { name: /Delete workout/ }).click();
  await sheet(page).getByRole("button", { name: "Delete", exact: true }).click();
  expect((await state(page)).workouts).toHaveLength(30);
  await page.locator(".toast").getByRole("button", { name: "Undo" }).click();
  expect((await state(page)).workouts).toHaveLength(31);
  await expect(page.locator(".hcard").first()).toContainText(tplName);

  // ---- Coach preview: blue numbers only when it is on ----
  async function lowerSetOne() {
    await page.getByRole("button", { name: "Start", exact: true }).click();
    await page.locator('.tcard', { hasText: "Upper A" }).click();
    await sheet(page).getByRole("button", { name: "Start Upper A" }).click();
    const dd = await draft(page);
    const e0 = dd.exercises[0], ws = e0.rows.filter((r) => r.type === "N" || r.type === "F");
    const rp = await page.locator(`[data-key="${ws[0].id}:reps"]`).getAttribute("placeholder");
    await page.locator(`[data-key="${ws[0].id}:reps"]`).fill(String(Math.max(1, Number(rp) - 2)));
    await page.locator(`[data-act="check"][data-id="${ws[0].id}"]`).click();
    return { e0, ws };
  }
  // off (default): no re-anchoring, no blue numbers
  let run = await lowerSetOne();
  await expect(page.locator(".sheet .c-in.moved")).toHaveCount(0);
  await expect(page.locator(".sheet .goal")).toHaveCount(0);
  await page.locator('[data-act="cancel-wk"]').click();
  await sheet(page).getByRole("button", { name: "Cancel workout" }).click();
  // on: set 2 re-anchors after a low set 1
  await page.getByRole("button", { name: "Coach", exact: true }).click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.locator('[data-act="coach-pref"]').click();
  await expect(page.locator('[data-act="coach-pref"] .switch.on')).toHaveCount(1);
  await shot(page, "17-settings-light");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page.getByText("Your lifts")).toBeVisible();
  await shot(page, "18-coach-preview-light");
  await page.locator('.ls-row:not([disabled]), .ls-other').first().click();
  await expect(sheet(page)).toBeVisible();
  await shot(page, "19-lifts-sheet-light");
  await page.keyboard.press("Escape");
  run = await lowerSetOne();
  await expect(page.locator(`[data-key="${run.ws[1].id}:reps"].moved`)).toHaveCount(1);
  await expect(page.locator(".sheet .chip.exp").first()).toBeVisible();
  await shot(page, "20-workout-coach-light");
  await page.locator('[data-act="cancel-wk"]').click();
  await sheet(page).getByRole("button", { name: "Cancel workout" }).click();

  // ---- lift page ----
  await page.getByRole("button", { name: "Exercises", exact: true }).click();
  await noBadText(page);
  await shot(page, "21-exercises-light");
  await page.locator('.li', { hasText: "Bench Press (Barbell)" }).click();
  await expect(page.locator(".chart svg")).toBeVisible();
  await expect(page.getByText("Records")).toBeVisible();
  await expect(page.getByText("Est. 1RM")).toBeVisible();
  await noBadText(page);
  await shot(page, "22-lift-light");
  await page.getByRole("button", { name: "History", exact: true }).first().click();
  await expect(page.locator(".lhs").first()).toBeVisible();
  await shot(page, "23-lift-history-light");
  await page.getByRole("button", { name: "Back", exact: true }).click();

  // ---- Start tab, template preview and editor ----
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await shot(page, "24-start-light");
  await page.locator('.tcard', { hasText: "Upper B" }).click();
  await shot(page, "25-tplpreview-light");
  await sheet(page).getByRole("button", { name: "Edit template" }).click();
  await expect(page.locator(".full")).toContainText("Edit template");
  await noBadText(page);
  await shot(page, "26-tpl-editor-light");
  await page.locator(".full-top").getByRole("button", { name: "Cancel" }).click();
  await page.keyboard.press("Escape");

  // ---- dark theme screenshots of every tab ----
  await page.emulateMedia({ colorScheme: "dark" });
  for (const [tab, name] of [["Coach", "coach"], ["History", "history"], ["Start", "start"], ["Exercises", "exercises"]]) {
    await page.getByRole("button", { name: tab, exact: true }).click();
    await noBadText(page);
    await shot(page, "dark-" + name);
  }
  await page.getByRole("button", { name: "Coach", exact: true }).click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await shot(page, "dark-settings");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.locator('.pc-head [data-act="start"], .hero [data-act="start"]').first().click();
  await shot(page, "dark-workout");
  await page.locator('[data-act="wmenu"]').click();
  await shot(page, "dark-wmenu");
  await page.keyboard.press("Escape");
  await page.locator('[data-act="cancel-wk"]').click();
  await shot(page, "dark-confirm");
  await sheet(page).getByRole("button", { name: "Cancel workout" }).click();
  await page.emulateMedia({ colorScheme: "light" });

  // ---- 320 px: no horizontal scroll on any tab ----
  await page.setViewportSize({ width: 320, height: 640 });
  for (const tab of ["Coach", "History", "Start", "Exercises"]) {
    await page.getByRole("button", { name: tab, exact: true }).click();
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(over, tab + " at 320 px").toBeLessThanOrEqual(0);
    await shot(page, "320-" + tab.toLowerCase());
  }
  await page.getByRole("button", { name: "Coach", exact: true }).click();
  await page.locator('.pc-head [data-act="start"], .hero [data-act="start"]').first().click();
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(over, "workout at 320 px").toBeLessThanOrEqual(0);
  await shot(page, "320-workout");

  expect(errors.filter((e) => !/Service Worker registration blocked/.test(e))).toEqual([]);
});
