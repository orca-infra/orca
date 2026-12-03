import { expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { keepRunning } from "../../commands/start";
import { status } from "../../commands/status";
import { fakeContext } from "../support/fake";

test("orca status: each project's state and what keeps it up, its memory, the forwards and the proxy, and orca's memory of Docker's", async () => {
  const t = fakeContext();
  const dir = join(t.home, "dev", "app");
  mkdirSync(dir, { recursive: true });
  await keepRunning(t.ctx, dir);
  t.lines.length = 0;
  expect(await status(t.ctx)).toBe(0);
  expect(t.output()).toMatch(/^app\s+● running, kept up, using 1 GB\s+~\/dev\/app$/m);
  expect(t.output()).toContain("Forwards: none (the proxy is");
  expect(t.output()).toContain("Memory: orca's 1 running container uses 1 GB of the 16 GB Docker has in all");
});

test("orca status with no projects says how to make one", async () => {
  const t = fakeContext();
  await status(t.ctx);
  expect(t.output()).toContain("No projects yet.");
  expect(t.output()).toContain("Memory: orca's 0 running containers use 0 MB");
});
