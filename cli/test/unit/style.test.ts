import { expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { keepRunning } from "../../commands/start";
import { checkLines as lines, tell, tellOutcome, tellWarning } from "../../ui/words";
import type { Result } from "../../commands/doctor";
import { status } from "../../commands/status";
import { settings } from "../../commands/settings";
import { colorFor, style, table } from "../../style";
import { fakeContext } from "../support/fake";

const ESC = "\x1b[";
const said = () => {
  const out: string[] = [];
  return { out, say: (l = "") => void out.push(l) };
};

test("color only on a terminal, and never with NO_COLOR (--no-color) or TERM=dumb", () => {
  const before = process.env.NO_COLOR;
  delete process.env.NO_COLOR;
  expect(colorFor({ isTTY: true })).toBe(true);
  expect(colorFor({ isTTY: false })).toBe(false);
  expect(colorFor({})).toBe(false);
  process.env.NO_COLOR = "1";
  expect(colorFor({ isTTY: true })).toBe(false);
  if (before === undefined) delete process.env.NO_COLOR;
  else process.env.NO_COLOR = before;
  const term = process.env.TERM;
  process.env.TERM = "dumb";
  expect(colorFor({ isTTY: true })).toBe(false);
  if (term === undefined) delete process.env.TERM;
  else process.env.TERM = term;
  expect(style(true)("green", "x")).toBe(`${ESC}32mx${ESC}39m`);
  expect(style(false)("green", "x")).toBe("x");
});

test("with color, a warning's ! is yellow and a fix cyan; without, both are plain", () => {
  const on = said();
  const careful = { kind: "forward-not-running", project: "app" } as const;
  tellWarning({ ...on, color: true }, careful);
  expect(on.out).toEqual([`${ESC}33m!${ESC}39m app isn't running; the address works once it is.`, `  ${ESC}36morca start${ESC}39m`]);
  const off = said();
  tellWarning(off, careful);
  tell({ ...off, color: false }, { text: "done", fix: "orca list" });
  expect(off.out).toEqual(["! app isn't running; the address works once it is.", "  orca start", "done", "  orca list"]);
});

test("with color, the doctor's marks go by status, not checked is dim and fixes cyan; without, no escape codes", () => {
  const o: Result[] = [
    { check: "proxy:running", status: "pass", finding: { kind: "proxy-running" } },
    { check: "docker:engine", status: "fail", finding: { kind: "proxy-down", proxy: "orca-proxy", runtime: "docker-desktop" } },
    { check: "container:ready", status: "not checked", finding: { kind: "not-checked", below: "docker:engine" } },
  ];
  const on = lines(o, true);
  expect(on[0]).toBe(`${ESC}32m✓${ESC}39m Forwards proxy: running`);
  expect(on[1]).toStartWith(`${ESC}31m✗${ESC}39m`);
  expect(on).toContain(`    ${ESC}36mStart it: docker start orca-proxy${ESC}39m`);
  expect(on.at(-1)).toBe(`${ESC}2m- Containers: not checked, as Docker isn't working${ESC}22m`);
  expect(lines(o).join("\n")).not.toContain(ESC);
});

test("orca status colors a running project green only with color on; a command's outcome stays plain either way", async () => {
  for (const color of [true, false]) {
    const t = fakeContext();
    const dir = join(t.home, "dev", "app");
    mkdirSync(dir, { recursive: true });
    await keepRunning(t.ctx, dir);
    t.lines.length = 0;
    t.ctx.color = color;
    await status(t.ctx);
    expect(t.output()).toContain("● running");
    expect(t.output().includes(`${ESC}32m`)).toBe(color);
    const outcome = said();
    tellOutcome(outcome, await settings(t.ctx, "app", {}));
    expect(outcome.out.join("\n")).not.toContain(ESC);
  }
});

test("a table: header in capitals, columns aligned on the text with color aside, no trailing spaces", () => {
  const rows = [["app", { text: "older", format: "yellow" as const }, "2026-10-31"], ["web", "current", ""]];
  expect(table(false, ["PROJECT", "IMAGE", "BUILT"], rows)).toEqual(["PROJECT  IMAGE    BUILT", "app      older    2026-10-31", "web      current"]);
  expect(table(true, ["PROJECT", "IMAGE", "BUILT"], rows)[1]).toBe(`app      ${ESC}33molder  ${ESC}39m  2026-10-31`);
});
