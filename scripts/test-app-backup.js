"use strict";

// Strong + Coach backup export/import: lossless round trip, a newer version
// refused whole with the reason, garbage refused.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.resolve(__dirname, "..");
const AT = "2026-11-20T12:00:00.000Z";

(async () => {
  const backup = await import(pathToFileURL(path.join(ROOT, "app", "lib", "backup.js")).href);
  const csv = await import(pathToFileURL(path.join(ROOT, "app", "lib", "strong-csv.js")).href);
  const tests = [];
  const test = (name, fn) => tests.push({ name, fn });

  function populatedState() {
    const base = {
      schema: "strong-coach-state", version: 1,
      settings: { units: "lb", defaultRest: 120, theme: "dark", coach: true, plates: { lb: { bar: 45, have: { "45": true, "2.5": true } }, kg: { bar: 20, have: { "1.25": true } } }, restAlerts: true, reminderDays: 4 },
      exercises: [], templates: [], workouts: [], rests: {},
      coach: { notices: [{ id: "n1", kind: "stalled", key: "x", state: "dismissed", createdAt: AT, decidedAt: AT }], deloadNext: {}, deloadWeekUntil: "2026-11-27" },
      importAudit: []
    };
    const parsed = csv.parseStrongCsv(fs.readFileSync(path.join(ROOT, "tests", "fixtures", "app", "strong-synthetic.csv"), "utf8"), { unit: "lb" });
    const state = csv.applyImport(base, csv.planImport(base, parsed, { now: AT }), {}, { now: AT });
    state.templates = csv.inferTemplates(state, { days: 120, today: "2026-11-20", now: AT });
    state.rests[state.exercises[0].id] = { warm: [60, 90], work: [180, 180, 150] };
    state.coach.deloadNext[state.exercises[1].id] = true;
    state.workouts[3].note = "Unicode: café — 💪, \"quotes\" and a\nnewline";
    return state;
  }

  test("export then import is lossless", () => {
    const state = populatedState();
    const file = backup.exportBackup(state, { now: AT });
    assert.match(file.filename, /^strong-coach-backup-\d{4}-\d{2}-\d{2}\.json$/);
    assert.equal(file.mime, "application/json");
    const payload = JSON.parse(file.text);
    assert.equal(payload.format, "strong-coach-backup");
    assert.equal(payload.version, 1);
    assert.equal(payload.exportedAt, AT);
    const restored = backup.parseBackup(file.text);
    assert.equal(restored.ok, true, restored.error);
    assert.equal(restored.error, null);
    assert.deepEqual(restored.state, state);
    assert.equal(JSON.stringify(restored.state), JSON.stringify(state), "byte-identical state");
    assert.equal(restored.exportedAt, AT);
    const twice = backup.exportBackup(restored.state, { now: AT });
    assert.equal(twice.text, file.text, "a second export is identical");
  });

  test("a backup of a newer version is refused whole, with the reason", () => {
    const state = populatedState();
    const newer = JSON.parse(backup.exportBackup(state, { now: AT }).text);
    newer.version = 2;
    const refused = backup.parseBackup(JSON.stringify(newer));
    assert.equal(refused.ok, false);
    assert.equal(refused.state, null);
    assert.match(refused.error, /newer version/);
    assert.match(refused.error, /version 2/);
    const newerState = JSON.parse(backup.exportBackup(state, { now: AT }).text);
    newerState.state.version = 2;
    const refusedState = backup.parseBackup(JSON.stringify(newerState));
    assert.equal(refusedState.ok, false);
    assert.match(refusedState.error, /newer version/);
  });

  test("garbage and wrong files are refused", () => {
    const cases = [
      ["", /empty/],
      ["   ", /empty/],
      ["not json {", /not valid JSON/],
      ["[1,2,3]", /not a Strong Coach backup/],
      ["null", /not a Strong Coach backup/],
      ["42", /not a Strong Coach backup/],
      [JSON.stringify({ format: "something-else", version: 1 }), /not a Strong Coach backup/],
      [JSON.stringify({ backupSchemaVersion: "comprehensive-fitness-backup/3.0.0", appDataVersion: 3, sessions: [] }), /old Comprehensive Fitness app/],
      [JSON.stringify({ format: "strong-coach-backup", version: "1", state: {} }), /unreadable version/],
      [JSON.stringify({ format: "strong-coach-backup", version: 0, state: {} }), /unreadable version/],
      [JSON.stringify({ format: "strong-coach-backup", version: 1 }), /no app data/],
      [JSON.stringify({ format: "strong-coach-backup", version: 1, state: { schema: "other", version: 1 } }), /not in the Strong Coach format/],
      [JSON.stringify({ format: "strong-coach-backup", version: 1, state: { schema: "strong-coach-state", version: 1, settings: {}, exercises: [], templates: [] } }), /"workouts" is missing/],
      [JSON.stringify({ format: "strong-coach-backup", version: 1, state: { schema: "strong-coach-state", version: 1, exercises: [], templates: [], workouts: [] } }), /settings are missing/],
      [JSON.stringify({ format: "strong-coach-backup", version: 1, state: { schema: "strong-coach-state", version: 1, settings: {}, exercises: [], templates: [], workouts: [{ id: "a", exercises: [] }, { id: "a", exercises: [] }] } }), /share an id/],
      [JSON.stringify({ format: "strong-coach-backup", version: 1, state: { schema: "strong-coach-state", version: 1, settings: {}, exercises: [], templates: [], workouts: [7] } }), /workout is unreadable/]
    ];
    for (const [text, reason] of cases) {
      const result = backup.parseBackup(text);
      assert.equal(result.ok, false, `accepted: ${text.slice(0, 60)}`);
      assert.equal(result.state, null);
      assert.match(result.error, reason, text.slice(0, 60));
    }
    assert.equal(backup.parseBackup(undefined).ok, false);
    assert.equal(backup.parseBackup(Buffer.from("x")).ok, false);
    assert.throws(() => backup.exportBackup(null), /no app state/);
  });

  test("prototype keys in a file are dropped, never applied", () => {
    const text = backup.exportBackup(populatedState(), { now: AT }).text.replace('"settings":{', '"settings":{"__proto__":{"polluted":true},');
    const result = backup.parseBackup(text);
    assert.equal(result.ok, true, result.error);
    assert.equal({}.polluted, undefined);
    assert.equal(Object.prototype.hasOwnProperty.call(result.state.settings, "__proto__"), false);
  });

  test("an extra validator can refuse the state", () => {
    const text = backup.exportBackup(populatedState(), { now: AT }).text;
    const result = backup.parseBackup(text, { validate: () => ({ ok: false, errors: ["settings.units: lb or kg"] }) });
    assert.equal(result.ok, false);
    assert.match(result.error, /settings\.units/);
  });

  test("Core's validateState accepts a restored backup (when model.js exists)", async () => {
    let model;
    try { model = await import(pathToFileURL(path.join(ROOT, "app", "lib", "model.js")).href); } catch { return; }
    const result = backup.parseBackup(backup.exportBackup(populatedState(), { now: AT }).text, { validate: model.validateState });
    assert.equal(result.ok, true, result.error);
  });

  let passed = 0;
  for (const { name, fn } of tests) {
    try { await fn(); passed += 1; console.log(`ok - ${name}`); }
    catch (error) { console.error(`not ok - ${name}\n  ${error.stack || error.message}`); }
  }
  console.log(`\nbackup: ${passed}/${tests.length} passed`);
  if (passed !== tests.length) process.exit(1);
})().catch((error) => { console.error(error); process.exit(1); });
