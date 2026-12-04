import { expect, test } from "bun:test";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { keepRunning, start } from "../../commands/start";
import { CHECKS, checkup, doctor, healthJson, notPassing, projectOf, underFailure, type Result, type Scope } from "../../commands/doctor";
import { checkLines as lines, worded } from "../../ui/words";
import type { Facts, OpenFiles } from "../../health";
import type { Container } from "../../containers";
import { OrcaError, stuck } from "../../errors";
import { fakeContext } from "../support/fake";

type Box = { project: string; running?: boolean; missing?: string[]; ran?: boolean; oom?: boolean };
type Given = { answers?: boolean; desktop?: string | null; openFiles?: OpenFiles | null; boxes?: Box[]; proxy?: { needed: boolean; running: boolean } };

/** Facts as given, the rest healthy */
function given(g: Given = {}): Facts {
  const boxes = g.boxes ?? [{ project: "a" }, { project: "b" }];
  const container = (b: Box) => ({ name: `orca-${b.project}`, running: b.running ?? true, oomKilled: b.oom ?? false, labels: {} }) as unknown as Container;
  return {
    runtime: "docker-desktop",
    missingCommands: async () => [],
    limits: async () => null,
    engine: async () => (g.answers === false ? { answers: false, version: null, memory: null, cpus: null } : { answers: true, version: "27.0.0", memory: 16 * 1024 ** 3, cpus: 10 }),
    holder: async () => (g.desktop === null ? null : { runtime: "docker-desktop", state: g.desktop ?? "running" }),
    memory: async () => [{ container: "orca-a", used: 1024 ** 3 }],
    openFiles: async () => (g.openFiles === undefined ? { process: "p", count: 900, max: 245760 } : g.openFiles),
    containers: async () => boxes.map((b) => ({ project: b.project, container: container(b) })),
    readiness: async ({ project }) => {
      const b = boxes.find((x) => x.project === project)!;
      const ran = b.ran ?? true;
      return { ran, said: ran ? null : "OCI runtime exec failed", missing: (b.missing ?? []).map((target) => ({ source: `/Users/me/dev/${project}`, target })) };
    },
    proxy: async () => g.proxy ?? { needed: false, running: false },
  };
}

const ALL: Scope = { projects: "all" };
const run = (g: Given, scope: Scope = ALL) => checkup(fakeContext().ctx, scope, { openFiles: true }, given(g));
/** What isn't passing, as the command line words it */
const findings = (o: Result[]) => notPassing(o).map((r) => (({ about, text, fix }) => ({ text: `${about}: ${text}.`, ...(fix ? { fix } : {}) }))(worded(r)));
const by = (o: Result[], check: string) => o.filter((x) => x.check === check).map((x) => x.status);

test("every check is named component:measurement, once, and needs only checks listed before it: lowest layer first", () => {
  const names = CHECKS.map((c) => c.name);
  expect(new Set(names).size).toBe(names.length);
  for (const [i, c] of CHECKS.entries()) {
    expect(c.name).toMatch(/^[a-z-]+:[a-z-]+$/);
    expect(c.needs.filter((n) => !names.slice(0, i).includes(n))).toEqual([]);
  }
});

test("all well: each check passes, on a line of its own with its mark", async () => {
  const o = await run({});
  expect(o.filter((x) => x.status !== "pass")).toEqual([]);
  expect(lines(o)).toContain("✓ Folders from this Mac: present in 2/2 running containers");
  expect(lines(o)).toContain("✓ File sharing: 900 open files (p), 0% of 245,760 max per process");
  expect(lines(o)).toContain("✓ a's container: ready for terminals");
});

test("no Docker Desktop, no open-file count: those checks have nothing to check, and the rest go on", async () => {
  const o = await run({ desktop: null, openFiles: null });
  expect(by(o, "docker-desktop:status")).toEqual([]);
  expect(by(o, "file-sharing:open-files")).toEqual([]);
  expect(by(o, "container:ready")).toEqual(["pass", "pass"]);
});

test("Docker not answering fails, and what stands on it isn't checked rather than judged", async () => {
  const o = await run({ answers: false, boxes: [{ project: "a", missing: ["/workspace"] }] });
  expect(by(o, "docker:engine")).toEqual(["fail"]);
  expect(by(o, "container:ready")).toEqual(["not checked"]);
  expect(by(o, "proxy:running")).toEqual(["not checked"]);
  expect(findings(o)).toEqual([{ text: "Docker: it isn't answering.", fix: expect.stringContaining("docker desktop restart") }]);
  expect(lines(o)).toContain("- Containers: not checked, as Docker isn't working");
});

test("Docker Desktop not running is below Docker itself", async () => {
  const o = await run({ desktop: "stopped" });
  expect(by(o, "docker-desktop:status")).toEqual(["fail"]);
  expect(by(o, "docker:engine")).toEqual(["not checked"]);
});

test("every running container missing its folders is file sharing itself, so the containers aren't judged one by one", async () => {
  const o = await run({ boxes: [{ project: "a", missing: ["/workspace"] }, { project: "b", missing: ["/workspace"] }] });
  expect(findings(o)).toEqual([{ text: "Folders from this Mac: no running container has its folders (a, b).", fix: expect.stringMatching(/--user root .*drop_caches.*docker desktop restart/) }]);
  expect(by(o, "container:ready")).toEqual(["not checked"]);
});

test("one container not ready: that container fails, with restarting it first", async () => {
  const o = await run({ boxes: [{ project: "a", missing: ["/workspace"] }, { project: "b" }] });
  expect(findings(o)).toEqual([{ text: "a's container: isn't ready: /workspace (/Users/me/dev/a on this Mac) isn't there inside it.", fix: expect.stringMatching(/^orca stop a, then orca start .*docker desktop restart/) }]);
});

test("Docker not running a command in a container is that container's, not missing folders", async () => {
  const o = await run({ boxes: [{ project: "a", ran: false }, { project: "b" }] });
  expect(by(o, "file-sharing:folders")).toEqual(["pass"]);
  expect(findings(o)).toEqual([{ text: "a's container: isn't ready: Docker couldn't run a command in it (OCI runtime exec failed).", fix: expect.stringContaining("orca stop a") }]);
});

test("open files at macOS's maximum fail, the one limit judged, and what's above isn't checked; uncountable is to look at", async () => {
  const full = await run({ openFiles: { process: "p", count: 122880, max: 122880 } });
  expect(by(full, "file-sharing:open-files")).toEqual(["fail"]);
  expect(worded(full.find((x) => x.check === "file-sharing:open-files")!).text).toContain("at the limit");
  expect(by(full, "file-sharing:folders")).toEqual(["not checked"]);
  const unknown = await run({ openFiles: { unknown: "it isn't running" } });
  expect(by(unknown, "file-sharing:open-files")).toEqual(["warn"]);
  expect(by(unknown, "file-sharing:folders")).toEqual(["pass"]);
});

test("the proxy down with forwards fails; a process killed for lack of memory is to look at, running or stopped", async () => {
  const o = await run({ proxy: { needed: true, running: false }, boxes: [{ project: "a", oom: true }, { project: "b", running: false, oom: true }] });
  const more = (p: string) => `Give it more: orca settings ${p} --memory <amount>; if Docker as a whole ran short, give Docker Desktop more memory (Settings, Resources)`;
  expect(findings(o)).toEqual([
    { text: "a's memory: Linux killed a process in its container for lack of memory since the container started (its own memory limit, or Docker's memory as a whole).", fix: more("a") },
    { text: "b's memory: Linux killed a process in its container for lack of memory during its last run (its own memory limit, or Docker's memory as a whole).", fix: more("b") },
    { text: "Forwards proxy: it isn't running, so no forward answers.", fix: "Start it: docker start orca-proxy" },
  ]);
});

test("scoped to a project, only that project's container is checked, with what's under every project", async () => {
  const boxes = [{ project: "a", missing: ["/workspace"], oom: true }, { project: "b", ran: false, oom: true }];
  const a = await run({ boxes }, { projects: ["a"] });
  expect(a.filter((x) => projectOf(x.finding)).map((x) => `${x.check} ${projectOf(x.finding)}`)).toEqual(["container:ready a", "memory:oom-killed a"]);
  const none = await run({ boxes }, { projects: [] });
  expect(none.filter((x) => projectOf(x.finding))).toEqual([]);
  expect(by(none, "docker:engine")).toEqual(["pass"]);
});

test("a light run asks only what Docker and orca already say: no command in a container, no open-file count, no docker stats", async () => {
  const asked: string[] = [];
  const f = given({ boxes: [{ project: "a", missing: ["/workspace"], oom: true }] });
  const watched: Facts = { ...f, readiness: (c) => (asked.push("readiness"), f.readiness(c)), openFiles: () => (asked.push("openFiles"), f.openFiles()), memory: () => (asked.push("memory"), f.memory()) };
  const light = await checkup(fakeContext().ctx, { projects: "all", cost: "light" }, { openFiles: true }, watched);
  expect(asked).toEqual([]);
  expect([...new Set(light.map((r) => r.check))]).toEqual(["docker-desktop:status", "docker:engine", "memory:oom-killed", "proxy:running"]);
  expect(notPassing(light).map((r) => `${r.check} ${projectOf(r.finding)}`)).toEqual(["memory:oom-killed a"]);
  // A project's page goes as far as its own container, and no further
  const page = await checkup(fakeContext().ctx, { projects: ["a"], cost: "each" }, { openFiles: true }, watched);
  expect(asked).toEqual(["readiness"]);
  expect(notPassing(page).map((r) => r.check)).toEqual(["container:ready", "memory:oom-killed"]);
});

test("--json: the IETF draft's vocabulary, a status and checks keyed component:measurement", async () => {
  const o = await run({ boxes: [{ project: "a", missing: ["/workspace"] }, { project: "b" }] });
  const j = healthJson(o);
  expect(j.status).toBe("fail");
  expect(j.checks["docker:engine"]).toEqual([{ status: "pass", output: "27.0.0, 16 GB, 10 CPUs" }]);
  expect(j.checks["container:ready"][0]).toEqual({ componentId: "a", status: "fail", output: expect.stringMatching(/^isn't ready: .*\norca stop a/) });
  expect(j.checks["file-sharing:open-files"]).toEqual([{ status: "pass", output: expect.any(String), observedValue: 900, observedUnit: "files" }]);
  // What wasn't checked is left out
  expect(healthJson(await run({ answers: false })).checks).toEqual({ "docker-desktop:status": [{ status: "pass", output: "running" }], "docker:engine": [expect.objectContaining({ status: "fail" })], "file-sharing:open-files": [expect.objectContaining({ status: "pass" })] });
});

test("orca doctor checks each running project's container, says how it stands, and logs states and numbers only", async () => {
  const t = fakeContext();
  const dir = join(t.home, "dev", "app");
  mkdirSync(dir, { recursive: true });
  await keepRunning(t.ctx, dir);
  // Exits 0 when nothing is down, 1 when something is, its summary last
  expect(await doctor(t.ctx, {})).toBe(0);
  expect(t.lines.at(-1)).toBe("Nothing is down.");
  t.state.containers.find((c) => c.name === "orca-app")!.missing = ["/home/node"];
  t.lines.length = 0;
  expect(await doctor(t.ctx, {})).toBe(1);
  expect(t.output()).toContain("✗ app's container\n    isn't ready: /home/node");
  expect(t.output()).toMatch(/One thing is down \(✗\)[^\n]*\n  What happened: /);
  expect(readFileSync(join(t.ctx.orcaDir, "logs/orca.log"), "utf8")).toMatch(/health docker:engine=pass .*container:ready\[app\]=fail/);
  t.lines.length = 0;
  expect(await doctor(t.ctx, { json: true })).toBe(1);
  expect(JSON.parse(t.output()).status).toBe("fail");
});

test("a container that isn't ready is a stuck failure about its project, and the checks under it find why", async () => {
  const t = fakeContext();
  const dir = join(t.home, "dev", "app");
  mkdirSync(dir, { recursive: true });
  await keepRunning(t.ctx, dir);
  t.state.containers.find((c) => c.name === "orca-app")!.missing = ["/workspace"];
  const e = await start(t.ctx, dir, {}).catch((x) => x);
  expect(e).toMatchObject({ message: expect.stringContaining("orca-app isn't ready"), fix: "Try: orca stop app, then orca start again. To work meanwhile: orca fallback", opts: { stuck: true, project: "app" } });
  expect(findings(await underFailure(t.ctx, e, { openFiles: false }))).toEqual([{ text: expect.stringContaining("app's container: isn't ready: /workspace"), fix: expect.any(String) }]);
  // A failure about no project checks no project's container
  expect(findings(await underFailure(t.ctx, new Error("unforeseen"), { openFiles: false }))).toEqual([]);
});

test("the log: a project's container in its own log, what changed and what failed, and no words from Docker or a container", async () => {
  const t = fakeContext();
  const dir = join(t.home, "dev", "app");
  mkdirSync(dir, { recursive: true });
  await keepRunning(t.ctx, dir);
  t.state.failing = ["exec orca-app", "stop orca-app"];
  await t.ctx.boxes.runOrFail("orca-app", { name: "secret", args: ["sh", "-c", "echo SECRET-ARG"] }).catch(() => {});
  await t.ctx.boxes.stop("orca-app").catch(() => {});
  const log = readFileSync(join(t.ctx.orcaDir, "projects/app/orca.log"), "utf8");
  expect(log).toMatch(/docker run orca-app exit 0 \d+ms/);
  expect(log).toMatch(/docker exec orca-app exit 1 \d+ms\n/);
  expect(log).toMatch(/docker stop orca-app exit 1 \d+ms\n/);
  expect(log).toContain("ready orca-app: ok");
  // Questions answered aren't news
  expect(log).not.toMatch(/docker (ps|inspect)/);
  expect(log).not.toContain("fake docker");
  // Neither its arguments nor anything run inside it
  expect(log).not.toContain("SECRET");
  expect(log).not.toContain(dir);
});

test("a failure of orca's machinery is stuck, so the checks and the ways to get going again apply; a wrong request isn't", async () => {
  const t = fakeContext({ failing: ["stop"] });
  const failed = await t.ctx.boxes.stop("orca-x").catch((e) => e);
  expect(stuck(failed)).toBe(true);
  expect(stuck(new OrcaError("There's no project named x."))).toBe(false);
  expect(stuck(new Error("unforeseen"))).toBe(true);
});
