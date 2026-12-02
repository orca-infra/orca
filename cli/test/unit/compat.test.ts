import { afterEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { CURRENT, checkSupported, generation, HOMES, OLDER, olderFor, TERMINALS, type Status } from "../../compat";
import { type Container } from "../../containers";

const box = (labels: Record<string, string>, home: string | null = "/h"): Container => ({
  name: "orca-app",
  running: false,
  startedAt: 0,
  image: "sha256:x",
  labels,
  workspace: "/w",
  home,
  networks: [],
  memory: 0,
  cpus: 0, oomKilled: false,
});

const statuses = OLDER.map((o) => o.status);
afterEach(() => OLDER.forEach((o, i) => (o.status = statuses[i])));
const set = (id: string, status: Status) => (OLDER.find((o) => o.id === id)!.status = status);

test("older containers are known by what they lack; newer ones by their label", () => {
  expect(generation(box({}, null))).toBe(0);
  expect(generation(box({}))).toBe(HOMES);
  expect(generation(box({ "orca.terminals": "1" }))).toBe(TERMINALS);
  expect(generation(box({ "orca.terminals": "1", "orca.up": "1" }))).toBe(TERMINALS);
  expect(generation(box({ "orca.generation": "7" }))).toBe(7);
  expect(olderFor(box({ "orca.generation": String(CURRENT) }))).toEqual([]);
  expect(olderFor(box({})).map((o) => o.id)).toEqual(["before-terminals"]);
});

test("every older generation is supported, silently, until one is deprecated", () => {
  expect(checkSupported(box({}), "orca start --fresh")).toEqual([]);
});

test("a deprecated generation is returned with its date, for the caller to say", () => {
  set("before-terminals", { deprecated: "2027-01-31" });
  expect(checkSupported(box({}), "orca start --fresh")).toEqual([{ id: "before-terminals", until: "2027-01-31" }]);
});

test("a removed generation is refused even when an older one is only deprecated", () => {
  set("before-homes", { deprecated: "2027-01-31" });
  set("before-terminals", "removed");
  expect(() => checkSupported(box({}, null), "orca start --fresh")).toThrow("no longer supports");
});

test("a removed generation is refused, saying how to recreate", () => {
  set("before-terminals", "removed");
  expect(() => checkSupported(box({}), "orca start --fresh")).toThrow("no longer supports");
});

test("the list of older generations is well formed", () => {
  expect(new Set(OLDER.map((o) => o.id)).size).toBe(OLDER.length);
  // Oldest first, each below what orca makes now
  expect(OLDER.map((o) => o.below)).toEqual([...OLDER.map((o) => o.below)].sort((a, b) => a - b));
  for (const o of statuses.map((status, i) => ({ ...OLDER[i], status }))) {
    expect(o.below).toBeLessThanOrEqual(CURRENT);
    expect(o.what).toBeTruthy();
    for (const f of o.files) expect(existsSync(join(import.meta.dir, "../../..", f))).toBe(true);
    if (typeof o.status === "object") expect(Number.isNaN(Date.parse(o.status.deprecated)) || !/^\d{4}-\d{2}-\d{2}$/.test(o.status.deprecated)).toBe(false);
  }
});
