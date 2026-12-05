"use strict";

// Plan §4.5 and handoff §3.1: workout dates are local calendar dates, never
// UTC midnight, and same-day sessions order by completion time. Every case
// runs in child processes under zones east and west of UTC, because the
// defect only shows when the process zone differs from UTC.

const assert = require("node:assert/strict");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ZONES = ["Pacific/Auckland", "Asia/Tokyo", "UTC", "America/Chicago", "Pacific/Honolulu"];
const root = path.resolve(__dirname, "..");

function childCases() {
  const coach = require("../coach-engine");
  const zone = process.env.TZ;
  const local = (month, day, hour, minute = 0) => new Date(2026, month - 1, day, hour, minute).toISOString();
  const cases = [];
  const test = (name, fn) => cases.push({ name, fn });

  test("the zone under test is the process zone", () => {
    assert.equal(Intl.DateTimeFormat().resolvedOptions().timeZone, zone);
  });

  test("a date-only value is a local date and never an instant", () => {
    assert.equal(coach.localDateKey("2026-11-20"), "2026-11-20");
    assert.equal(coach.completionInstant("2026-11-20"), null);
    assert.equal(coach.completionInstant(undefined), null);
    assert.equal(coach.completionInstant(""), null);
  });

  test("an instant maps to the local calendar date of this zone", () => {
    // 07:00 local on 20 Nov is the 20th here whatever its UTC date is.
    assert.equal(coach.localDateKey(local(11, 20, 7)), "2026-11-20");
    assert.equal(coach.localDateKey(local(11, 20, 23, 30)), "2026-11-20");
    assert.equal(coach.localDateKey(local(11, 21, 0, 15)), "2026-11-21");
  });

  test("a floating local date-time (the replay format) keeps its written date", () => {
    assert.equal(coach.localDateKey("2026-11-20T23:30:00"), "2026-11-20");
    assert.equal(coach.completionInstant("2026-11-20T23:30:00"), new Date(2026, 10, 20, 23, 30).getTime());
  });

  test("impossible calendar dates are refused, not rolled over", () => {
    assert.throws(() => coach.localDateKey("2026-02-30"), TypeError);
    assert.throws(() => coach.localDateKey("2026-13-01T10:00:00Z"), TypeError);
    assert.equal(coach.completionInstant("2026-02-30T10:00:00Z"), null);
    assert.throws(() => coach.localDateKey("not a date"), TypeError);
  });

  test("a same-morning workout precedes a session started later that morning", () => {
    const morning = { date: "2026-11-20", completedAt: local(11, 20, 7) };
    const reference = { date: "2026-11-20", createdAt: local(11, 20, 8) };
    assert.equal(coach.occursBefore(morning, reference), true);
    // The defect this replaces: east of UTC, UTC midnight of the date is after the start.
    if (new Date(2026, 10, 20).getTimezoneOffset() < 0) {
      assert.ok(Date.parse("2026-11-20") >= Date.parse(reference.createdAt), "premise: the old comparison excluded it here");
    }
  });

  test("a late-evening workout precedes the next morning's session", () => {
    const evening = { date: "2026-11-20", completedAt: local(11, 20, 23, 30) };
    const reference = { date: "2026-11-21", createdAt: local(11, 21, 6) };
    assert.equal(coach.occursBefore(evening, reference), true);
  });

  test("same local date: a later completion, an unknown completion and the reference itself are not before", () => {
    const reference = { date: "2026-11-20", createdAt: local(11, 20, 8) };
    assert.equal(coach.occursBefore({ date: "2026-11-20", completedAt: local(11, 20, 9) }, reference), false);
    assert.equal(coach.occursBefore({ date: "2026-11-20", completedAt: reference.createdAt }, reference), false);
    assert.equal(coach.occursBefore({ date: "2026-11-20" }, reference), false);
    assert.equal(coach.occursBefore({ date: "2026-11-20", completedAt: "2026-11-20" }, reference), false);
    assert.equal(coach.occursBefore({ date: "2026-11-21", completedAt: local(11, 20, 7) }, reference), false,
      "A later local date is never before, whatever its instant");
    assert.equal(coach.occursBefore({ date: "2026-11-19" }, reference), true, "An earlier local date needs no instant");
  });

  test("same-day order is completion time, not id; then id; unknown times first", () => {
    const items = [
      { date: "2026-11-20", completedAt: local(11, 20, 18), id: "a-evening" },
      { date: "2026-11-21", completedAt: local(11, 21, 6), id: "0-next-day" },
      { date: "2026-11-20", completedAt: local(11, 20, 7), id: "z-morning" },
      { date: "2026-11-20", id: "m-untimed" },
      { date: "2026-11-20", completedAt: local(11, 20, 7), id: "y-morning-tie" },
      { date: "2026-11-19", completedAt: local(11, 20, 1), id: "late-night" }
    ];
    const order = items.slice().sort(coach.compareChronological).map((item) => item.id);
    assert.deepEqual(order, ["late-night", "m-untimed", "y-morning-tie", "z-morning", "a-evening", "0-next-day"]);
    const keyed = items.map((item) => ({ item, key: coach.chronologyKey(item) }))
      .sort((a, b) => coach.compareChronologyKeys(a.key, b.key)).map(({ item }) => item.id);
    assert.deepEqual(keyed, order, "Precomputed keys sort identically");
  });

  test("a workout dated the previous day but finished after local midnight stays on its own date", () => {
    // Started 23:00, finished 00:40: the stored local date is the start date.
    const item = { date: "2026-11-19", completedAt: local(11, 20, 0, 40) };
    assert.equal(coach.occursBefore(item, { date: "2026-11-20", createdAt: local(11, 20, 0, 30) }), true);
  });

  let failures = 0;
  for (const { name, fn } of cases) {
    try { fn(); console.log(`PASS [${zone}] ${name}`); }
    catch (error) { failures += 1; console.error(`FAIL [${zone}] ${name}`); console.error(error.stack); }
  }
  process.exitCode = failures ? 1 : 0;
}

function run(args, env) {
  return spawnSync(process.execPath, args, { cwd: root, env: { ...process.env, ...env }, encoding: "utf8" });
}

function parent() {
  let failures = 0;
  for (const zone of ZONES) {
    const unit = run([__filename], { TZ: zone, CF_LOCAL_DATE_ORDER_CHILD: "1" });
    process.stdout.write(unit.stdout);
    if (unit.status !== 0) { failures += 1; process.stderr.write(unit.stderr || ""); }
    // The adapter group drives the real ordered app sources and the engine.
    const adapter = run([path.join(__dirname, "test-coach-adapter.js")], { TZ: zone, CF_ADAPTER_TEST_FILTER: "same-day history" });
    const line = (adapter.stdout.match(/^(PASS|FAIL) .*$/m) || ["(no result)"])[0];
    console.log(`${adapter.status === 0 ? "PASS" : "FAIL"} [${zone}] adapter: ${line.replace(/^(PASS|FAIL) /, "")}`);
    if (adapter.status !== 0) { failures += 1; process.stderr.write(adapter.stdout + (adapter.stderr || "")); }
  }
  assert.equal(failures, 0, `${failures} zone run(s) failed`);
  console.log(`local-date-order: passed in ${ZONES.length} zones`);
}

if (process.env.CF_LOCAL_DATE_ORDER_CHILD === "1") childCases();
else parent();
