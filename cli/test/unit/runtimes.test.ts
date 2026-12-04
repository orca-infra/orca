// The runtimes: which one orca uses, and what the Podman adapter does of its own (where its API
// is, what holds it, what it can't do), over the same fake docker command as Docker Desktop's.
import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkup } from "../../commands/doctor";
import { forward } from "../../commands/forward";
import { keepRunning, start } from "../../commands/start";
import { status } from "../../commands/status";
import type { Result } from "../../docker";
import { chosenRuntime, openRuntime, RUNTIMES } from "../../runtimes";
import { checkLines } from "../../ui/words";
import { fakeContext } from "../support/fake";

const ok = (stdout: string): Result => ({ code: 0, stdout: stdout + "\n", stderr: "" });

/** A context whose runtime is Podman: `podman` answers what's given (argv after `podman`, joined), and the docker command records where it was pointed */
function onPodman(platform: NodeJS.Platform, podman: Record<string, Result>, state: Parameters<typeof fakeContext>[0] = {}) {
  const t = fakeContext(state);
  const asked: string[] = [];
  const host = async (argv: string[]): Promise<Result> => {
    asked.push(argv.join(" "));
    if (argv[0] !== "podman") return { code: 1, stdout: "", stderr: "" };
    return podman[argv.slice(1).join(" ")] ?? { code: 1, stdout: "", stderr: `podman: unknown ${argv.slice(1).join(" ")}` };
  };
  const pointed: (string | undefined)[] = [];
  const cli = {
    run: (args: string[], env?: Record<string, string>) => (pointed.push(env?.DOCKER_HOST), t.docker.run(args)),
    attach: (args: string[], env?: Record<string, string>) => (pointed.push(env?.DOCKER_HOST), t.docker.attach(args)),
  };
  t.ctx.boxes = openRuntime("podman", { cli, host, log: t.ctx.log, places: t.ctx, platform });
  return { ...t, asked, pointed };
}

const LINUX_SOCKET = { "info --format {{.Host.RemoteSocket.Path}}": ok("/run/user/1001/podman/podman.sock") };
const MAC_MACHINE = (home: string, state = "running") => ({
  "machine inspect --format {{.ConnectionInfo.PodmanSocket.Path}}": ok("/var/folders/x/podman/podman-machine-default-api.sock"),
  "machine inspect --format {{.State}}": ok(state),
  "machine inspect --format {{range .Mounts}}{{.Source}}:{{end}}": ok(`${home}:/private:`),
  "machine inspect --format {{.Rootful}}": ok("false"),
});

function project(t: ReturnType<typeof fakeContext>, name = "app", folder = join(t.home, "dev", name)) {
  mkdirSync(folder, { recursive: true });
  const dir = join(t.ctx.orcaDir, "projects", name);
  mkdirSync(join(dir, "home"), { recursive: true });
  writeFileSync(join(dir, "project-path"), folder + "\n");
  return folder;
}

test("with no runtime set, orca uses Docker Desktop", () => {
  const t = fakeContext();
  expect(chosenRuntime(t.ctx, {})).toEqual({ id: "docker-desktop", from: "default" });
  expect(t.ctx.boxes.runtime).toBe("docker-desktop");
  expect(RUNTIMES.map((r) => r.id)).toEqual(["docker-desktop", "podman"]);
});

test("runtime in config.json chooses it, ORCA_RUNTIME overrides it, and a runtime orca doesn't know is refused", () => {
  const t = fakeContext();
  mkdirSync(t.ctx.orcaDir, { recursive: true });
  writeFileSync(join(t.ctx.orcaDir, "config.json"), JSON.stringify({ runtime: "podman" }));
  expect(chosenRuntime(t.ctx, {})).toEqual({ id: "podman", from: "config" });
  expect(chosenRuntime(t.ctx, { ORCA_RUNTIME: "docker-desktop" })).toEqual({ id: "docker-desktop", from: "env" });
  writeFileSync(join(t.ctx.orcaDir, "config.json"), JSON.stringify({ runtime: "colima" }));
  expect(() => chosenRuntime(t.ctx, {})).toThrow("runtime in ~/");
  expect(() => chosenRuntime(t.ctx, { ORCA_RUNTIME: "nope" })).toThrow('ORCA_RUNTIME names a runtime orca doesn\'t know: "nope"');
});

test("Podman: the docker command is pointed at the socket Podman says it serves, asked once (Linux: the user's own; a Mac: the machine's)", async () => {
  const linux = onPodman("linux", LINUX_SOCKET);
  await linux.ctx.boxes.list();
  await linux.ctx.boxes.list();
  expect(new Set(linux.pointed)).toEqual(new Set(["unix:///run/user/1001/podman/podman.sock"]));
  expect(linux.asked.filter((a) => a.includes("RemoteSocket"))).toHaveLength(1);

  const mac = onPodman("darwin", MAC_MACHINE("/Users/me"));
  await mac.ctx.boxes.terminal("orca-app", "1");
  expect(mac.pointed).toEqual(["unix:///var/folders/x/podman/podman-machine-default-api.sock"]);
});

test("Podman makes the same containers as Docker Desktop, with the same commands; its networks are made isolated, as Docker's are", async () => {
  const docker = fakeContext();
  const podman = onPodman("linux", LINUX_SOCKET);
  for (const t of [docker, podman]) await keepRunning(t.ctx, project(t));
  const strip = (t: { calls: string[][]; home: string }) => t.calls.map((c) => c.join(" ").replaceAll(t.home, "~"));
  // Podman asks its version, for how to isolate its networks (27.0.0 here: strict)
  const own = strip(podman).filter((c) => c !== "version --format {{.Server.Version}}");
  expect(own).toEqual(strip(docker).map((c) => c.replace("network create --label orca.network=app", "network create --label orca.network=app --opt isolate=strict")));
  expect(own).toContain("network create --label orca.network=app --opt isolate=strict orca-net-app");
});

test("Podman not installed, the docker command not installed, the machine stopped: each said, with what to do", async () => {
  const none = onPodman("darwin", { "machine inspect --format {{.ConnectionInfo.PodmanSocket.Path}}": { code: 127, stdout: "", stderr: "podman: command not found" } });
  await expect(none.ctx.boxes.list()).rejects.toMatchObject({ message: "Podman isn't installed.", fix: expect.stringContaining("https://podman.io") });

  const noCli = onPodman("darwin", MAC_MACHINE("/Users/me"));
  noCli.docker.run = async () => ({ code: 127, stdout: "", stderr: "docker: command not found" });
  await expect(noCli.ctx.boxes.list()).rejects.toMatchObject({ message: "orca talks to Podman with the docker command, which isn't installed.", fix: "Install the command alone: brew install docker" });

  const stopped = onPodman("darwin", MAC_MACHINE("/Users/me", "stopped"));
  stopped.docker.run = async () => ({ code: 1, stdout: "", stderr: "Cannot connect to Podman" });
  await expect(stopped.ctx.boxes.list()).rejects.toMatchObject({ message: "Podman's machine is stopped.", fix: "Start it: podman machine start" });

  const linux = onPodman("linux", LINUX_SOCKET);
  linux.docker.run = async () => ({ code: 1, stdout: "", stderr: "Cannot connect" });
  await expect(linux.ctx.boxes.list()).rejects.toMatchObject({ message: "Podman isn't answering.", fix: expect.stringContaining("systemctl --user start podman.socket") });
});

test("Podman on a Mac: a folder its machine doesn't share is refused before anything is made", async () => {
  const t = onPodman("darwin", MAC_MACHINE("/Users/me"));
  // The test's home isn't under /Users/me, so neither is the project
  const folder = project(t);
  await expect(start(t.ctx, folder, {})).rejects.toMatchObject({ message: expect.stringContaining(`Podman's machine doesn't share ${folder}`), fix: expect.stringContaining("podman machine init --volume") });
  expect(t.calls.some((c) => c[0] === "run" || c[0] === "create")).toBe(false);
});

test("Podman rootless can't publish ports below 1024: a URL on one is refused, saying why and what to use", async () => {
  const t = onPodman("linux", { ...LINUX_SOCKET, "info --format {{.Host.Security.Rootless}}": ok("true") });
  project(t);
  await expect(forward(t.ctx, { project: "app", add: 3000, url: "https://dev.app.test" })).rejects.toMatchObject({
    message: "Podman runs containers rootless here, so the forwards proxy can't publish port 443 on this Mac.",
    fix: "Use a URL with a port of 1024 or above, e.g. https://dev.myapp.com:8443",
  });
  // Rootful, it can
  const rootful = onPodman("linux", { ...LINUX_SOCKET, "info --format {{.Host.Security.Rootless}}": ok("false") });
  project(rootful);
  await forward(rootful.ctx, { project: "app", add: 3000, url: "https://dev.app.test" });
  expect(rootful.calls.find((c) => c[0] === "run")).toContain("127.0.0.1:443:443");
});

test("orca doctor and orca status say it's Podman, and its version: its machine, the docker command, its engine, and Podman's own fixes", async () => {
  const t = onPodman("darwin", MAC_MACHINE("/Users/me"));
  const lines = checkLines(await checkup(t.ctx, { projects: "all", cost: "light" }, { openFiles: true }));
  expect(lines.slice(0, 3)).toEqual(["✓ Podman machine: running", "✓ docker command: installed", expect.stringMatching(/^✓ Podman: 27\.0\.0/)]);
  await status(t.ctx);
  expect(t.output()).toContain("Runtime: Podman 27.0.0");

  const down = onPodman("darwin", MAC_MACHINE("/Users/me", "stopped"));
  expect(checkLines(await checkup(down.ctx, { projects: "all", cost: "light" }, { openFiles: true })).slice(0, 5)).toEqual([
    "✗ Podman machine",
    "    it says it's stopped",
    "    Start it: podman machine start",
    "✓ docker command: installed",
    "- Docker: not checked, as Podman machine isn't working",
  ]);
});

test("on Podman, orca doctor checks the docker command is installed, and says how to install it alone", async () => {
  const t = onPodman("darwin", MAC_MACHINE("/Users/me"));
  t.docker.run = async () => ({ code: 127, stdout: "", stderr: "docker: command not found" });
  const lines = checkLines(await checkup(t.ctx, { projects: "all", cost: "light" }, { openFiles: true }));
  expect(lines.slice(1, 4)).toEqual(["✗ docker command", "    it isn't installed, and orca talks to Podman through it", "    Install the command alone: brew install docker"]);
  expect(lines[4]).toBe("- Docker: not checked, as docker command isn't working");
});

test("a runtime's version that doesn't give what orca relies on is a doctor warning naming each, with the version that does: never a refusal", async () => {
  const doctorOn = async (t: ReturnType<typeof fakeContext>) => {
    const results = await checkup(t.ctx, { projects: "all", cost: "light" }, { openFiles: true });
    return { found: results.find((r) => r.check === "runtime:version"), lines: checkLines(results).join("\n") };
  };
  const old = await doctorOn(onPodman("linux", LINUX_SOCKET, { version: "4.9.3" }));
  expect(old.found).toMatchObject({ status: "warn", finding: { kind: "runtime-limits", version: "4.9.3", minimum: "5.0", supported: false } });
  expect(old.lines).toContain(
    "! Podman\n    4.9.3 is older than orca supports (5.0); and doesn't give projects' networks kept apart (from 5.0), or changing a container's memory and CPUs so the change lasts (from 5.1), or boxes kept off containers on its own default network (from 6.0)\n    Update Podman to 6.0 or later",
  );
  const five = await doctorOn(onPodman("linux", LINUX_SOCKET, { version: "5.7.0" }));
  expect(five.found).toMatchObject({ status: "warn", finding: { supported: true, notHeld: [{ limit: "default-network-apart", from: "6.0" }] } });
  expect((await doctorOn(onPodman("linux", LINUX_SOCKET, { version: "6.2.1" }))).found).toBeUndefined();

  const desktop = await doctorOn(fakeContext({ platform: "Docker Desktop 4.36.0 (175267)" }));
  expect(desktop.lines).toContain("! Docker Desktop\n    4.36.0 is older than orca supports (4.37); and doesn't give its own state in orca doctor (from 4.37)\n    Update Docker Desktop to 4.37 or later");
  expect((await doctorOn(fakeContext({ platform: "Docker Desktop 4.52.0 (200000)" }))).found).toBeUndefined();
  // Docker Engine alone (Linux) has no Docker Desktop version to judge
  expect((await doctorOn(fakeContext({ platform: "Docker Engine - Community" }))).found).toBeUndefined();
});

test("Podman's project networks are made isolate=strict from 6.0, which walls off its own default network too; before, isolate=true", async () => {
  for (const [version, isolate] of [["6.0.0", "strict"], ["5.7.0", "true"]]) {
    const t = onPodman("linux", LINUX_SOCKET, { version });
    await t.ctx.boxes.makeNetwork("orca-net-app", "orca.network=app");
    expect(t.calls).toContainEqual(["network", "create", "--label", "orca.network=app", "--opt", `isolate=${isolate}`, "orca-net-app"]);
  }
});

test("orca status names the runtime and its version: Docker Desktop by default", async () => {
  const t = fakeContext();
  await status(t.ctx);
  expect(t.output()).toContain("Runtime: Docker Desktop (Docker 27.0.0)");
});

test("Podman 5.1 and later change a container's memory and CPUs with podman update; before 5.1 (no update in its API, and changes lost on restart) it's refused, saying why", async () => {
  const GB = 1024 ** 3;
  const update = `update --memory=${12 * GB} --memory-swap=${24 * GB} --cpus=2 orca-app`;
  const recent = onPodman("linux", { ...LINUX_SOCKET, [update]: ok("orca-app") });
  await recent.ctx.boxes.setResources("orca-app", { memory: 12 * GB, cpus: 2 });
  // podman's own command: through the API, the CPUs don't change
  expect(recent.asked).toContain(`podman ${update}`);
  expect(recent.calls.some((c) => c[0] === "update")).toBe(false);

  const old = onPodman("linux", LINUX_SOCKET);
  const run = old.docker.run.bind(old.docker);
  old.docker.run = async (args) => (args[0] === "version" ? { code: 0, stdout: "4.9.3\n", stderr: "" } : run(args));
  await expect(old.ctx.boxes.setResources("orca-app", { memory: 12 * GB, cpus: 2 })).rejects.toMatchObject({
    message: "Podman 4.9.3 can't change an existing container's memory and CPUs so they last (Podman 5.1 can).",
    fix: expect.stringContaining("orca start --fresh"),
  });
  expect(old.calls.some((c) => c[0] === "update")).toBe(false);
});

test("Podman: a terminal is passed COLORTERM only when it's set, as Podman's API refuses a name without a value", async () => {
  const before = process.env.COLORTERM;
  try {
    delete process.env.COLORTERM;
    const t = onPodman("linux", LINUX_SOCKET);
    await t.ctx.boxes.terminal("orca-app", "1");
    expect(t.attached[0]).not.toContain("COLORTERM");
    process.env.COLORTERM = "truecolor";
    await t.ctx.boxes.terminal("orca-app", "1");
    expect(t.attached[1]).toContain("COLORTERM");
  } finally {
    if (before === undefined) delete process.env.COLORTERM;
    else process.env.COLORTERM = before;
  }
});

test("RUNTIMES.md's table has a column for every runtime orca has, and no other", () => {
  const doc = readFileSync(join(import.meta.dir, "../../../RUNTIMES.md"), "utf8");
  const header = doc.split("\n").find((l) => l.startsWith("| |"))!;
  expect(header.split("|").map((c) => c.trim()).filter(Boolean)).toEqual(RUNTIMES.map((r) => r.name));
});
