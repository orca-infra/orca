// What orca asks of the container runtime, frozen: every command path, run against the same fake
// projects, records the exact docker commands it makes, in order (the snapshot beside this file).
// A change to how orca reaches the runtime must leave these as they are; a change that means to
// call the runtime differently updates the snapshot on purpose, and says so in its PR.
import { expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { del } from "../../commands/delete";
import { doctor } from "../../commands/doctor";
import { fallback } from "../../commands/fallback";
import { forward } from "../../commands/forward";
import { list } from "../../commands/list";
import { settings } from "../../commands/settings";
import { keepRunning, start } from "../../commands/start";
import { status } from "../../commands/status";
import { stop } from "../../commands/stop";
import { world } from "../support/world";
import type { FakeState } from "../support/fake";
import type { Result } from "../../docker";
import { openRuntime } from "../../runtimes";

const NOW = Date.UTC(2026, 10, 1);

/** The same projects every time: running with terminals and forwards, stopped, from before terminals, kept up, without a container */
function projects(state: Partial<FakeState> = {}) {
  const t = world(
    [
      { name: "app", container: "running", terminals: [["1", "claude", "Fix login", true], ["2", "bash"]], forwards: [3000, "3001 https://dev.app.test:8443"], sessions: [{ id: "11111111-2222-3333-4444-555555555555", title: "Fix login", updated: NOW }] },
      { name: "web", container: "stopped" },
      { name: "old", container: "stopped", old: true },
      { name: "kept", container: "running", terminals: [] },
      { name: "bare", container: "none" },
    ],
    { networks: [{ name: "orca-net-app", subnet: "172.20.0.0/16", labels: { "orca.network": "app" } }], ...state },
  );
  t.state.containers.find((c) => c.name === "orca-kept")!.up = true;
  t.state.containers.find((c) => c.name === "orca-app")!.networks = ["orca-net-app"];
  t.state.containers.push({ name: "orca-proxy", running: true, labels: { "orca.proxy": "true", "orca.port": "7320", "orca.ports": "8443" }, networks: ["orca-net-app"] });
  const folder = (name: string) => join(t.home, "dev", name);
  mkdirSync(folder("fresh"), { recursive: true });
  /** A dashboard request, as the guard passes it on */
  const call = async (method: string, path: string, body?: unknown) =>
    (await t.api(new Request(`http://127.0.0.1:7321${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { "content-type": "application/json" } })))!.status;
  return { ...t, folder, call };
}

type World = ReturnType<typeof projects>;

/** Every path, by name: what it runs */
const PATHS: Record<string, (t: World) => Promise<unknown>> = {
  "start: a folder with no project yet": (t) => start(t.ctx, t.folder("fresh"), {}),
  "start: a stopped project": (t) => start(t.ctx, t.folder("web"), {}),
  "start: a running project, attaching to a terminal by name": (t) => start(t.ctx, t.folder("app"), { terminal: "1" }),
  "start: a running project, a new terminal": (t) => start(t.ctx, t.folder("app"), { new: true }),
  "start: a running project, a command": (t) => start(t.ctx, t.folder("app"), { command: ["claude", "--resume"] }),
  "start: a kept-up project": (t) => start(t.ctx, t.folder("kept"), { new: true }),
  "start: --fresh": (t) => start(t.ctx, t.folder("web"), { fresh: true }),
  "start: a container from before terminals": (t) => start(t.ctx, t.folder("old"), {}),
  "start: a container from before terminals, a command": (t) => start(t.ctx, t.folder("old"), { command: ["ls"] }),
  "start: a project without a container": (t) => start(t.ctx, t.folder("bare"), {}),
  "up: a stopped project": (t) => keepRunning(t.ctx, t.folder("web")),
  "up: a running project": (t) => keepRunning(t.ctx, t.folder("app")),
  "up: a folder with no project yet": (t) => keepRunning(t.ctx, t.folder("fresh")),
  "stop: with terminals, --yes": (t) => stop(t.ctx, "app", { yes: true }),
  "stop: not running": (t) => stop(t.ctx, "web", { yes: true }),
  "settings: show": (t) => settings(t.ctx, "app", {}),
  "settings: set a running project's": (t) => settings(t.ctx, "app", { memory: "12g", cpus: "2" }),
  "settings: set a stopped project's": (t) => settings(t.ctx, "web", { memory: "6g" }),
  "settings: back to the defaults": (t) => settings(t.ctx, "app", { memory: "default" }),
  "settings: defaults, show": (t) => settings(t.ctx, null, { defaults: true }),
  "settings: defaults, set": (t) => settings(t.ctx, null, { defaults: true, cpus: "2" }),
  "forward: list": (t) => forward(t.ctx, { project: "app" }),
  "forward: add": (t) => forward(t.ctx, { project: "web", add: 4000 }),
  "forward: add with a URL": (t) => forward(t.ctx, { project: "app", add: 3000, url: "https://x.app.test:9443" }),
  "forward: remove a URL": (t) => forward(t.ctx, { project: "app", remove: "https://dev.app.test:8443" }),
  "forward: remove the last forwards": async (t) => {
    await forward(t.ctx, { project: "app", remove: 3001 });
    t.sequence.push("--");
    return forward(t.ctx, { project: "app", remove: 3000 });
  },
  "delete: --yes": (t) => del(t.ctx, "web", { yes: true }),
  "delete: --home --yes": (t) => del(t.ctx, "web", { home: true, yes: true }),
  "delete: a running project": (t) => del(t.ctx, "app", { yes: true }),
  "fallback: home": (t) => fallback(t.ctx, t.folder("web"), { kind: "home" }),
  "fallback: fresh home, a command": (t) => fallback(t.ctx, t.folder("web"), { kind: "fresh-home", command: ["ls"] }),
  "fallback: no folders": (t) => fallback(t.ctx, t.folder("web"), { kind: "no-folders" }),
  "fallback: no folders, a command": (t) => fallback(t.ctx, t.folder("web"), { kind: "no-folders", command: ["ls"] }),
  doctor: (t) => doctor(t.ctx, {}),
  status: (t) => status(t.ctx),
  list: (t) => list(t.ctx, {}),
  "list --json": (t) => list(t.ctx, { json: true }),
  "dashboard: info": (t) => t.call("GET", "/api/info"),
  "dashboard: health": (t) => t.call("GET", "/api/health"),
  "dashboard: sharing": (t) => t.call("GET", "/api/health/sharing"),
  "dashboard: doctor": (t) => t.call("GET", "/api/doctor"),
  "dashboard: sessions": (t) => t.call("GET", "/api/sessions"),
  "dashboard: projects": (t) => t.call("GET", "/api/projects"),
  "dashboard: project": (t) => t.call("GET", "/api/projects/app"),
  "dashboard: project health": (t) => t.call("GET", "/api/projects/app/health"),
  "dashboard: settings": (t) => t.call("GET", "/api/projects/app/settings"),
  "dashboard: set settings": (t) => t.call("POST", "/api/projects/app/settings", { memory: "10g" }),
  "dashboard: create": (t) => t.call("POST", "/api/projects", { name: "made" }),
  "dashboard: open": (t) => t.call("POST", "/api/projects/app/open", {}),
  "dashboard: open a session": (t) => t.call("POST", "/api/projects/app/open", { session: "11111111-2222-3333-4444-555555555555" }),
  "dashboard: open a terminal": (t) => t.call("POST", "/api/projects/app/open", { terminal: "1" }),
  "dashboard: up": (t) => t.call("POST", "/api/projects/web/up", {}),
  "dashboard: stop": (t) => t.call("POST", "/api/projects/app/stop", {}),
  "dashboard: recreate": (t) => t.call("POST", "/api/projects/web/recreate", {}),
  "dashboard: add a forward": (t) => t.call("POST", "/api/projects/web/forwards", { port: "5000" }),
  "dashboard: remove a forward": (t) => t.call("DELETE", "/api/projects/app/forwards/3001"),
  "dashboard: delete": (t) => t.call("POST", "/api/projects/web/delete", { confirm: "web", home: false }),
};

/** The same projects, run by Podman (6.0 on Linux): the docker command pointed at its socket, and podman's own commands, both recorded in order */
function onPodman() {
  const t = projects({ version: "6.0.0" });
  const host = async (argv: string[]): Promise<Result> => {
    t.sequence.push(`host ${argv.join(" ")}`);
    if (argv.join(" ") === "podman info --format {{.Host.RemoteSocket.Path}}") return { code: 0, stdout: "/run/user/1000/podman/podman.sock\n", stderr: "" };
    if (argv[0] === "podman" && argv[1] === "update") return { code: 0, stdout: "", stderr: "" };
    return { code: 1, stdout: "", stderr: "" };
  };
  t.ctx.boxes = openRuntime("podman", { cli: t.docker, host, log: t.ctx.log, places: t.ctx, platform: "linux" });
  return t;
}

for (const [runtime, make] of [["", projects], [", on Podman", onPodman]] as const)
test(`each command path makes exactly the runtime calls it made before${runtime}`, async () => {
  const made: Record<string, string[]> = {};
  for (const [name, path] of Object.entries(PATHS)) {
    const t = make();
    let ended: string;
    try {
      ended = `ended: ${JSON.stringify(await path(t))}`;
    } catch (e) {
      ended = `failed: ${(e as Error).message}`;
    }
    made[name] = [...t.sequence, ended].map((l) => l.replaceAll(t.home, "<home>"));
  }
  expect(made).toMatchSnapshot();
});
