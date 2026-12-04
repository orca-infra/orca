import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createApi } from "../../server/api";
import { pathOf, ROUTES, type Params, type RouteName } from "../../shared/routes";
import { fakeContext } from "../support/fake";
import { OUTCOMES } from "../../ui/words";

const SESSION = "11111111-2222-3333-4444-555555555555";

function setup(state = {}) {
  const t = fakeContext(state);
  const folder = join(t.home, "dev/app");
  mkdirSync(folder, { recursive: true });
  const record = join(t.ctx.orcaDir, "projects/app");
  mkdirSync(join(record, "home/.claude/projects/-workspace"), { recursive: true });
  writeFileSync(join(record, "project-path"), folder + "\n");
  const s = join(record, `home/.claude/projects/-workspace/${SESSION}.jsonl`);
  writeFileSync(s, JSON.stringify({ type: "ai-title", aiTitle: "Fix login" }) + "\n");
  utimesSync(s, 2000, 2000);
  // A terminal app, as on any system without the macOS default
  writeFileSync(join(t.ctx.orcaDir, "config.json"), JSON.stringify({ terminal: ["term", "{command}"] }));
  const api = createApi(t.ctx, { orca: "/usr/local/bin/orca", version: "abc1234" });
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await api(new Request(`http://127.0.0.1:7321${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { "content-type": "application/json" } }));
    return { status: res!.status, body: await res!.json() };
  };
  return { ...t, folder, record, call };
}

test("projects list each project's state, folder, forwards and update flag", async () => {
  const t = setup({ latest: "sha256:new" });
  t.state.containers.push({ name: "orca-app", running: true, image: "sha256:old", home: join(t.record, "home") });
  writeFileSync(join(t.record, "forwards"), "3000\n");
  const { status, body } = await t.call("GET", "/api/projects");
  expect(status).toBe(200);
  expect(body).toEqual([
    expect.objectContaining({ name: "app", folder: "~/dev/app", state: "running", imageUpdate: true, forwards: [{ port: 3000, url: "http://3000.app.localhost:7320", urls: [] }] }),
  ]);
});

test("a project's detail adds its sessions and image dates", async () => {
  const t = setup({ latest: "sha256:new", created: { "sha256:new": "2026-10-21T18:30:00Z", "sha256:old": "2026-09-01T00:00:00Z" } });
  t.state.containers.push({ name: "orca-app", image: "sha256:old", home: join(t.record, "home") });
  const { body } = await t.call("GET", "/api/projects/app");
  expect(body.sessions).toEqual([{ project: "app", id: SESSION, title: "Fix login", updated: 2000000 }]);
  expect(body.image).toEqual({ container: "2026-09-01T00:00:00Z", newest: "2026-10-21T18:30:00Z" });
});

test("projects count their open terminals; the detail lists them", async () => {
  const t = setup();
  const terminals = ["1|1|2000|claude|host|Fix login", "2|0|1000|bash|host|host"];
  t.state.containers.push({ name: "orca-app", running: true, image: "sha256:new", labels: { "orca.terminals": "1" }, home: join(t.record, "home"), terminals });
  expect((await t.call("GET", "/api/projects")).body[0].terminalCount).toBe(2);
  const { body } = await t.call("GET", "/api/projects/app");
  expect(body.terminals).toEqual([
    { name: "1", attached: 1, active: 2000000, command: "claude", title: "Fix login" },
    { name: "2", attached: 0, active: 1000000, command: "bash", title: null },
  ]);
});

test("stopping from the page reports only the outcome: its dialog listed the terminals", async () => {
  const t = setup();
  t.state.containers.push({ name: "orca-app", running: true, image: "sha256:new", labels: { "orca.terminals": "1" }, home: join(t.record, "home"), terminals: ["1|0|1000|bash|host|host"] });
  expect((await t.call("POST", "/api/projects/app/stop", {})).body).toEqual({ outcome: { kind: "stopped", project: "app" }, warnings: [] });
  expect(t.state.containers[0].running).toBe(false);
});

test("projects say whether they're kept up; starting one kept up from the page reports the outcome", async () => {
  const t = setup();
  t.state.containers.push({ name: "orca-app", image: "sha256:new", labels: { "orca.terminals": "1", "orca.up": "1" }, workspace: t.folder, home: join(t.record, "home") });
  expect((await t.call("GET", "/api/projects")).body[0]).toMatchObject({ keptUp: false });
  expect((await t.call("POST", "/api/projects/app/up", {})).body).toEqual({ outcome: { kind: "up", project: "app" }, warnings: [] });
  expect((await t.call("GET", "/api/projects/app")).body).toMatchObject({ state: "running", keptUp: true });
});

test("box settings: what it has, where each comes from, what it uses; setting them reports the outcome", async () => {
  const t = setup();
  t.state.containers.push({ name: "orca-app", running: true, image: "sha256:new", labels: { "orca.terminals": "1" }, home: join(t.record, "home"), used: "2.1GiB" });
  expect((await t.call("GET", "/api/projects/app/settings")).body).toEqual({
    memory: 8 * 1024 ** 3,
    cpus: 4,
    from: { memory: "orca", cpus: "orca" },
    own: {},
    used: "2.1GiB",
    total: { memory: 16 * 1024 ** 3, cpus: 10 },
  });
  expect((await t.call("POST", "/api/projects/app/settings", { memory: "12g" })).body).toEqual({
    outcome: { kind: "resources-set", project: "app", resources: { memory: 12 * 1024 ** 3, cpus: 4 }, was: { memory: 8 * 1024 ** 3, cpus: 4 } },
    warnings: [],
  });
  expect((await t.call("GET", "/api/projects/app/settings")).body).toMatchObject({ memory: 12 * 1024 ** 3, own: { memory: "12g" } });
  expect((await t.call("POST", "/api/projects/app/settings", { cpus: "lots" })).status).toBe(400);
});

test("a container from before terminals has none to list", async () => {
  const t = setup();
  t.state.containers.push({ name: "orca-app", running: true, image: "sha256:new", labels: {}, home: join(t.record, "home") });
  expect((await t.call("GET", "/api/projects")).body[0].terminalCount).toBe(0);
  expect((await t.call("GET", "/api/projects/app")).body.terminals).toBeNull();
});

test("an unknown project is a 404 with the real names", async () => {
  const t = setup();
  const { status, body } = await t.call("GET", "/api/projects/nope");
  expect(status).toBe(404);
  expect(body.fix).toContain("app");
});

test("sessions from every project, newest first", async () => {
  const t = setup();
  const { body } = await t.call("GET", "/api/sessions");
  expect(body).toEqual([{ project: "app", id: SESSION, title: "Fix login", updated: 2000000 }]);
});

test("open starts the project in a new terminal", async () => {
  const t = setup();
  const { status } = await t.call("POST", "/api/projects/app/open", {});
  expect(status).toBe(200);
  expect(t.launched[0].join(" ")).toContain(`/usr/local/bin/orca start ${t.folder}`);
});

test("open with a session resumes it with claude", async () => {
  const t = setup();
  await t.call("POST", "/api/projects/app/open", { session: SESSION });
  expect(t.launched[0].join(" ")).toContain(`start ${t.folder} -- claude --resume ${SESSION}`);
});

test("open refuses a session that isn't the project's", async () => {
  const t = setup();
  for (const session of ["99999999-2222-3333-4444-555555555555", "x; rm -rf ~"]) {
    const { status } = await t.call("POST", "/api/projects/app/open", { session });
    expect(status).toBe(400);
  }
  expect(t.launched).toHaveLength(0);
});

test("open refuses a project that still needs migrating, saying how", async () => {
  const t = setup();
  t.state.containers.push({ name: "ralph-old", workspace: "/Users/me/dev/old" });
  const { status, body } = await t.call("POST", "/api/projects/old/open", {});
  expect(status).toBe(400);
  expect(body.fix).toContain("orca-migrate.sh");
});

test("new makes the record and opens it in a terminal", async () => {
  const t = setup();
  const { status } = await t.call("POST", "/api/projects", { name: "web" });
  expect(status).toBe(200);
  const ws = join(t.ctx.orcaDir, "projects/web/workspace");
  expect(existsSync(ws)).toBe(true);
  expect(t.launched[0].join(" ")).toContain(`start ${ws}`);
});

test("new refuses a bad name without making anything", async () => {
  const t = setup();
  const { status, body } = await t.call("POST", "/api/projects", { name: "../evil" });
  expect(status).toBe(400);
  expect(body.error).toContain("project name");
  expect(t.launched).toHaveLength(0);
});

test("recreate opens orca start --fresh, but not while the container runs", async () => {
  const t = setup();
  t.state.containers.push({ name: "orca-app", running: true, home: join(t.record, "home") });
  expect((await t.call("POST", "/api/projects/app/recreate", {})).status).toBe(400);
  t.state.containers[0].running = false;
  expect((await t.call("POST", "/api/projects/app/recreate", {})).status).toBe(200);
  expect(t.launched[0].join(" ")).toContain(`start --fresh ${t.folder}`);
});

test("forwards are added and removed", async () => {
  const t = setup();
  expect((await t.call("POST", "/api/projects/app/forwards", { port: 3000 })).status).toBe(200);
  expect(readFileSync(join(t.record, "forwards"), "utf8").trim()).toBe("3000");
  expect((await t.call("POST", "/api/projects/app/forwards", { port: "3000; x" })).status).toBe(400);
  expect((await t.call("DELETE", "/api/projects/app/forwards/3000", {})).status).toBe(200);
  expect(readFileSync(join(t.record, "forwards"), "utf8").trim()).toBe("");
});

test("a forward can have URLs too: added with one, each removed on its own, and whether its hostname points here", async () => {
  const t = setup();
  expect((await t.call("POST", "/api/projects/app/forwards", { port: 3000, url: "https://dev.myapp.com/cb" })).status).toBe(200);
  expect((await t.call("POST", "/api/projects/app/forwards", { port: 3000, url: "http://localhost:3000" })).status).toBe(200);
  expect(readFileSync(join(t.record, "forwards"), "utf8")).toBe("3000\n3000 https://dev.myapp.com\n3000 http://localhost:3000\n");
  const { body } = await t.call("GET", "/api/projects/app");
  expect(body.forwards[0].urls).toEqual([
    { url: "https://dev.myapp.com", pointsHere: false },
    { url: "http://localhost:3000", pointsHere: true },
  ]);
  expect((await t.call("GET", "/api/info")).body.proxy.ports).toEqual([443, 3000]);
  expect((await t.call("POST", "/api/projects/app/forwards", { port: 3000, url: "dev.myapp.com" })).status).toBe(400);
  expect((await t.call("DELETE", `/api/projects/app/forwards/${encodeURIComponent("https://dev.myapp.com")}`, {})).status).toBe(200);
  expect(readFileSync(join(t.record, "forwards"), "utf8")).toBe("3000\n3000 http://localhost:3000\n");
});

test("delete needs the project's name typed, and passes --home through", async () => {
  const t = setup();
  t.state.containers.push({ name: "orca-app", home: join(t.record, "home") });
  expect((await t.call("POST", "/api/projects/app/delete", { confirm: "nope" })).status).toBe(400);
  expect(t.state.containers).toHaveLength(1);
  const { status, body } = await t.call("POST", "/api/projects/app/delete", { confirm: "app", home: true });
  expect(status).toBe(200);
  expect(body.outcome).toEqual({ kind: "deleted", project: "app" });
  expect(existsSync(t.record)).toBe(false);
});

test("info gives the version and the proxy's state", async () => {
  const t = setup();
  const { body } = await t.call("GET", "/api/info");
  expect(body).toMatchObject({ version: "abc1234", proxy: { port: 7320, ports: [], running: false } });
  expect(body.ca.file).toBe("~/.orca/proxy/orca-ca.crt");
});

test("every route that changes something answers with what it did, so the page always has an outcome to show", async () => {
  const t = setup();
  // One working request per such route, in an order where each can succeed; a new route needs one here.
  // Its outcome is a fact the command line words too (the page's words have their own test)
  const examples: Record<string, { params?: Params; body?: unknown }> = {
    create: { body: { name: "made" } },
    open: { params: { project: "app" } },
    setSettings: { params: { project: "app" }, body: { memory: "12g" } },
    addForward: { params: { project: "app" }, body: { port: "3000" } },
    removeForward: { params: { project: "app", arg: "3000" } },
    up: { params: { project: "app" } },
    stop: { params: { project: "app" } },
    recreate: { params: { project: "app" } },
    remove: { params: { project: "app" }, body: { confirm: "app", home: false } },
  };
  const actions = (Object.keys(ROUTES) as RouteName[]).filter((r) => ROUTES[r].method !== "GET");
  expect(actions.filter((r) => !(r in examples))).toEqual([]);
  for (const [name, { params, body }] of Object.entries(examples)) {
    const { status, body: result } = await t.call(ROUTES[name as RouteName].method, pathOf(name as RouteName, params), body);
    expect({ name, status }).toEqual({ name, status: 200 });
    expect({ name, said: result.outcome?.kind in OUTCOMES }).toEqual({ name, said: true });
  }
});

test("health: the light checks for every project, never a command in a container; a project's own run asks its container; each logs only when what's down changes", async () => {
  const t = setup();
  t.state.containers.push({ name: "orca-app", running: true, oomKilled: true, labels: { "orca.project": "app", "orca.terminals": "1" }, image: "sha256:x", workspace: t.folder, home: join(t.record, "home"), missing: ["/workspace"] });
  const execs = () => t.calls.filter((c) => c[0] === "exec" || c[0] === "stats").length;
  const health = await t.call("GET", "/api/health");
  expect(execs()).toBe(0);
  expect(health.body.checks.map((c: { check: string }) => c.check)).not.toContain("container:ready");
  expect(health.body.checks).toContainEqual({ check: "memory:oom-killed", status: "warn", finding: { kind: "oom-killed", project: "app", running: true, runtime: "docker-desktop" } });
  const page = await t.call("GET", "/api/projects/app/health");
  expect(execs()).toBeGreaterThan(0);
  expect(page.body.checks).toContainEqual(expect.objectContaining({ check: "container:ready", status: "fail" }));
  expect(page.body.checks.map((c: { check: string }) => c.check)).not.toContain("file-sharing:folders");
  // File sharing, for the top of the page: every running container asked, no project's own findings
  const sharing = await t.call("GET", "/api/health/sharing");
  expect(sharing.body.checks.map((c: { check: string }) => c.check)).toContain("file-sharing:folders");
  expect(sharing.body.checks.map((c: { check: string }) => c.check)).not.toContain("file-sharing:open-files");
  expect(sharing.body.checks.filter((c: { finding: object }) => "project" in c.finding)).toEqual([]);
  await t.call("GET", "/api/health");
  await t.call("GET", "/api/projects/app/health");
  const health_ = readFileSync(join(t.ctx.orcaDir, "logs/orca.log"), "utf8").split("\n").filter((l) => l.includes(" health "));
  expect(health_).toHaveLength(3);
});

test("doctor gives each check with its fix; a failure of orca's machinery comes with what the checks find and what to try next, a wrong request without", async () => {
  const t = setup();
  t.state.containers.push({ name: "orca-app", running: true, labels: { "orca.project": "app", "orca.terminals": "1" }, image: "sha256:x", workspace: t.folder, home: join(t.record, "home"), missing: ["/workspace"] });
  const doctor = await t.call("GET", "/api/doctor");
  expect(doctor.body.status).toBe("fail");
  // What each check found, as data: each side words it
  expect(doctor.body.checks).toContainEqual({ check: "container:ready", status: "fail", finding: { kind: "container-unready", project: "app", problem: { ran: true, missing: [{ target: "/workspace", source: expect.any(String) }] }, runtime: "docker-desktop" } });
  expect(doctor.body.checks).toContainEqual({ check: "file-sharing:folders", status: "pass", finding: { kind: "folders", running: 1, asked: 1, missing: 1 } });

  t.state.failing = ["stop orca-app"];
  const failed = await t.call("POST", "/api/projects/app/stop", {});
  expect(failed.body.recover[0]).toBe("To get going again, in order:");
  expect(failed.body.findings).toEqual([]);
  t.state.failing = ["stop orca-app", "info"];
  const down = await t.call("POST", "/api/projects/app/stop", {});
  expect(down.body.findings).toEqual([{ check: "docker:engine", status: "fail", finding: { kind: "engine-down", runtime: "docker-desktop" } }]);
  const wrong = await t.call("POST", "/api/projects/nope/stop", {});
  expect(wrong.body.recover).toBeUndefined();
  expect(wrong.body.findings).toBeUndefined();
});
