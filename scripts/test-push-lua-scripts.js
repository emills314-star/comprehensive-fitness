"use strict";
// Every Redis Lua script under api/ is built from an array of lines. A script whose first
// line is a "-- tag" comment must be joined with newlines: joined with ";" the whole script
// is one line, the tag comments out all of it, and EVAL returns nil. That defect shipped
// from a8d4166 (2026-07-12) until 2026-12-04.
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert");

const ROOT = path.resolve(__dirname, "..");
const NEWLINE_JOIN = String.raw`"\n"`;

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else if (p.endsWith(".js")) out.push(p);
  }
  return out;
}

let scripts = 0;
for (const file of walk(path.join(ROOT, "api"))) {
  const name = path.relative(ROOT, file);
  const src = fs.readFileSync(file, "utf8");
  const re = /\[\s*\r?\n\s*("--[^"]*"(?:,\s*\r?\n\s*"(?:[^"\\]|\\.)*")*)\s*\r?\n\s*\]\.join\(([^)]*)\)/g;
  let m;
  while ((m = re.exec(src))) {
    scripts += 1;
    assert.strictEqual(m[2], NEWLINE_JOIN, `${name}: a Lua script tagged ${m[1].split(",")[0]} must be joined with a newline, not ${m[2]}`);
    // Rebuild the script as the module does and check that code survives the tag line.
    const lines = JSON.parse("[" + m[1] + "]");
    const executable = lines.join("\n").split("\n").filter((line) => !line.trim().startsWith("--"));
    assert.ok(executable.some((line) => /redis\.call|return /.test(line)), `${name}: script tagged ${lines[0]} has no executable line`);
  }
}
assert.ok(scripts >= 13, `expected at least 13 tagged Lua scripts under api/, found ${scripts}`);
console.log(`Push Lua script tests passed (${scripts} scripts).`);
