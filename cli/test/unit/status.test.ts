import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { keepRunning } from "../../commands/start";
import { describe, status } from "../../commands/status";
import type { Health } from "../../health";
import { docker } from "../../docker";
import { OrcaError, stuck } from "../../errors";
import { fakeContext, told } from "../support/fake";

const healthy: Health = {
  engine: { answers: true, version: "27.0.0", memory: 16 * 1024 ** 3, cpus: 10, running: 2 },
  desktop: "running",
  memory: [{ container: "orca-a", used: 1024 ** 3 }],
  outOfMemory: [],
  proxy: { needed: false, running: false },
  sharing: [{ project: "a", problem: null }, { project: "b", problem: null }],
  openFiles: { process: "com.docker.virtualization", count: 900, max: 245760 },
};

test("nothing down: the facts, and no problems", () => {
  const r = describe(healthy);
  expect(r.problems).toEqual([]);
  expect(r.facts.join("\n")).toContain("Folders from this Mac: there in all 2 running");
  expect(r.facts.join("\n")).toContain("900 files open, 0% of the 245,760 macOS allows a process");
});

test("Docker not answering is the one problem: nothing above it can be judged", () => {
  const r = describe({ ...healthy, engine: { answers: false, version: null, memory: null, cpus: null, running: null }, sharing: [{ project: "a", problem: "x" }] });
  expect(r.problems).toHaveLength(1);
  expect(r.problems[0].fix).toContain("docker desktop restart");
});

test("every container missing its folders is file sharing itself: restart Docker Desktop", () => {
  const r = describe({ ...healthy, sharing: [{ project: "a", problem: "/workspace isn't there" }, { project: "b", problem: "/workspace isn't there" }] });
  expect(r.problems).toHaveLength(1);
  expect(r.problems[0].text).toStartWith("No running container has its folders");
  expect(r.problems[0].fix).toContain("docker desktop restart");
});

test("one container not ready: restart it first, then Docker Desktop", () => {
  const r = describe({ ...healthy, sharing: [{ project: "a", problem: "/workspace isn't there" }, { project: "b", problem: null }] });
  expect(r.problems).toEqual([{ text: "a isn't ready: /workspace isn't there.", fix: expect.stringMatching(/^orca stop a, then orca start .*docker desktop restart/) }]);
});

test("the proxy down with forwards, a process out of memory, and open files at macOS's maximum are each a problem with its fix", () => {
  const r = describe({ ...healthy, proxy: { needed: true, running: false }, outOfMemory: ["a"], openFiles: { process: "p", count: 10, max: 10 } });
  expect(r.problems.map((p) => p.fix)).toEqual([expect.stringContaining("docker desktop restart"), "Give it more: orca settings a --memory <amount>", "Start it: docker start orca-proxy"]);
});

test("orca status checks each running project's container, and logs numbers only", async () => {
  const t = fakeContext();
  const dir = join(t.home, "dev", "app");
  mkdirSync(dir, { recursive: true });
  await keepRunning(t.ctx, dir);
  t.state.containers.find((c) => c.name === "orca-app")!.missing = ["/home/node"];
  const m = await told(t, status(t.ctx));
  expect(t.warnings[0].text).toContain("app isn't ready: /home/node");
  expect(m.text).toContain("One thing is down");
  expect(readFileSync(join(t.ctx.orcaDir, "logs/orca.log"), "utf8")).toMatch(/health dockerAnswers=true .*notReady=1/);
});

test("the log: a project's container in its own log, Docker's failure kept, and nothing from inside a container", async () => {
  const t = fakeContext();
  const dir = join(t.home, "dev", "app");
  mkdirSync(dir, { recursive: true });
  await keepRunning(t.ctx, dir);
  t.state.failing = ["exec orca-app", "stop orca-app"];
  await docker(t.ctx, ["exec", "orca-app", "sh", "-c", "echo SECRET-ARG"]).catch(() => {});
  await docker(t.ctx, ["stop", "orca-app"]).catch(() => {});
  const log = readFileSync(join(t.ctx.orcaDir, "projects/app/orca.log"), "utf8");
  expect(log).toMatch(/docker run orca-app exit 0 \d+ms/);
  expect(log).toMatch(/docker exec orca-app exit 1 \d+ms\n/);
  expect(log).toMatch(/docker stop orca-app exit 1 \d+ms: fake docker: stop orca-app failed/);
  expect(log).toContain("ready orca-app: ok");
  // Neither its arguments nor anything run inside it
  expect(log).not.toContain("SECRET");
  expect(log).not.toContain(dir);
  expect(existsSync(join(t.ctx.orcaDir, "logs/orca.log"))).toBe(true);
});

test("a failure of orca's machinery is stuck, so the ways to get going again apply; a wrong request isn't", async () => {
  const t = fakeContext({ failing: ["stop"] });
  const failed = await docker(t.ctx, ["stop", "orca-x"]).catch((e) => e);
  expect(stuck(failed)).toBe(true);
  expect(stuck(new OrcaError("There's no project named x."))).toBe(false);
  expect(stuck(new Error("unforeseen"))).toBe(true);
});
