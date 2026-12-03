import { expect, test } from "bun:test";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { keepRunning } from "../../commands/start";
import { describe, status } from "../../commands/status";
import type { Health } from "../../health";
import { docker } from "../../docker";
import { OrcaError, stuck } from "../../errors";
import { fakeContext, told } from "../support/fake";

const P = { orcaDir: "/Users/me/.orca", home: "/Users/me" };
const ready = (project: string, missing: string[] = [], ran = true) => ({ project, readiness: { ran, said: ran ? null : "OCI runtime exec failed", missing: missing.map((target) => ({ source: `/Users/me/dev/${project}`, target })) } });
const healthy: Health = {
  engine: { answers: true, version: "27.0.0", memory: 16 * 1024 ** 3, cpus: 10 },
  desktop: "running",
  memory: [{ container: "orca-a", used: 1024 ** 3 }],
  outOfMemory: [],
  proxy: { needed: false, running: false },
  sharing: [ready("a"), ready("b")],
  openFiles: { process: "com.docker.virtualization", count: 900, max: 245760 },
};

test("nothing down: the facts, and no problems", () => {
  const r = describe(P, healthy);
  expect(r.problems).toEqual([]);
  expect(r.facts.join("\n")).toContain("Folders from this Mac: there in all 2 running that could be asked");
  expect(r.facts.join("\n")).toContain("900 files open (com.docker.virtualization), 0% of the 245,760 macOS allows a process");
});

test("Docker not answering is the one problem: nothing above it can be judged", () => {
  const r = describe(P, { ...healthy, engine: { answers: false, version: null, memory: null, cpus: null }, sharing: [ready("a", ["/workspace"])] });
  expect(r.problems).toHaveLength(1);
  expect(r.problems[0].fix).toContain("docker desktop restart");
});

test("every container missing its folders is file sharing itself: restart Docker Desktop", () => {
  const r = describe(P, { ...healthy, sharing: [ready("a", ["/workspace"]), ready("b", ["/workspace"])] });
  expect(r.problems).toHaveLength(1);
  expect(r.problems[0].text).toStartWith("No running container has its folders");
  expect(r.problems[0].fix).toMatch(/drop_caches.*docker desktop restart/);
});

test("one container not ready: restart it first, then Docker Desktop", () => {
  const r = describe(P, { ...healthy, sharing: [ready("a", ["/workspace"]), ready("b")] });
  expect(r.problems).toEqual([{ text: "a isn't ready: /workspace (~/dev/a on this Mac) isn't there inside it.", fix: expect.stringMatching(/^orca stop a, then orca start .*docker desktop restart/) }]);
});

test("Docker not running a command in a container is its own problem, not missing folders", () => {
  const r = describe(P, { ...healthy, sharing: [ready("a", [], false), ready("b")] });
  expect(r.facts).toContainEqual("Folders from this Mac: there in all 2 running that could be asked");
  expect(r.problems).toEqual([{ text: "a isn't ready: Docker couldn't run a command in it (OCI runtime exec failed).", fix: expect.stringContaining("orca stop a") }]);
});

test("the proxy down with forwards, a process out of memory, and open files at macOS's maximum are each a problem with its fix", () => {
  const r = describe(P, { ...healthy, proxy: { needed: true, running: false }, outOfMemory: ["a"], openFiles: { process: "p", count: 10, max: 10 } });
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
  expect(readFileSync(join(t.ctx.orcaDir, "logs/orca.log"), "utf8")).toMatch(/health dockerAnswers=true .*foldersMissing=1/);
});

test("the log: a project's container in its own log, what changed and what failed, and no words from Docker or a container", async () => {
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
  expect(log).toMatch(/docker stop orca-app exit 1 \d+ms\n/);
  expect(log).toContain("ready orca-app: ok");
  // Questions answered aren't news
  expect(log).not.toMatch(/docker (ps|inspect)/);
  expect(log).not.toContain("fake docker");
  // Neither its arguments nor anything run inside it
  expect(log).not.toContain("SECRET");
  expect(log).not.toContain(dir);
});

test("a failure of orca's machinery is stuck, so the ways to get going again apply; a wrong request isn't", async () => {
  const t = fakeContext({ failing: ["stop"] });
  const failed = await docker(t.ctx, ["stop", "orca-x"]).catch((e) => e);
  expect(stuck(failed)).toBe(true);
  expect(stuck(new OrcaError("There's no project named x."))).toBe(false);
  expect(stuck(new Error("unforeseen"))).toBe(true);
});

test("open files at macOS's limit are said to be at it", () => {
  const r = describe(P, { ...healthy, openFiles: { process: "p", count: 122880, max: 122880 } });
  expect(r.facts).toContainEqual("Docker's file sharing: 122,880 files open (p), 100% of the 122,880 macOS allows a process: at the limit, so it can't open any more");
});
