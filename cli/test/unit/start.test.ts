import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { keepRunning, start } from "../../commands/start";
import { fakeContext } from "../support/fake";

function folder(home: string, name = "app") {
  const dir = join(home, "dev", name);
  mkdirSync(dir, { recursive: true });
  return dir;
}

const T = { "orca.terminals": "1" };
const homeOf = (t: ReturnType<typeof fakeContext>, name = "app") => join(t.ctx.orcaDir, "projects", name, "home");
const term = (name: string, command = "bash", title = "abc123") => `${name}|0|1792722000|${command}|abc123|${title}`;

test("a new folder gets a record, and a container in the background with its folder and home", async () => {
  const t = fakeContext();
  const dir = folder(t.home);
  await start(t.ctx, dir, {});
  const record = join(t.ctx.orcaDir, "projects/app");
  expect(readFileSync(join(record, "project-path"), "utf8").trim()).toBe(dir);
  expect(existsSync(join(record, "home"))).toBe(true);
  const run = t.calls.find((c) => c[0] === "run")!;
  expect(run.slice(0, 4)).toEqual(["run", "-d", "--name", "orca-app"]);
  expect(run).toContain("orca.project=app");
  expect(run).toContain(`${dir}:/workspace`);
  expect(run).toContain(`${join(record, "home")}:/home/node`);
  expect(run).toContain("ORCA_PROJECT=app");
  // The image's own main process keeps it running while terminals are open
  expect(run[run.length - 1]).toBe("orca:latest");
  expect(t.attached[0]).toEqual(["exec", "-it", "-e", "TERM=xterm-256color", "-e", "COLORTERM", "orca-app", "tmux", "new-session", "-A", "-s", "1"]);
});

test("a new home gets the Mac's git identity, and says so", async () => {
  const t = fakeContext({}, [], { "git config --global user.name": "Ada", "git config --global user.email": "ada@example.com" });
  await start(t.ctx, folder(t.home), {});
  expect(readFileSync(join(homeOf(t), ".gitconfig"), "utf8")).toContain("email = ada@example.com");
  expect(t.output()).toContain("Git identity: Ada <ada@example.com>, copied from this Mac");
});

test("--without git-identity leaves it out, and says so", async () => {
  const t = fakeContext({}, [], { "git config --global user.name": "Ada", "git config --global user.email": "ada@example.com" });
  await start(t.ctx, folder(t.home), { without: ["git-identity"] });
  expect(existsSync(join(homeOf(t), ".gitconfig"))).toBe(false);
  expect(t.output()).toContain("Git identity: left out");
});

test("an unknown feature for --without is refused", async () => {
  const t = fakeContext();
  await expect(start(t.ctx, folder(t.home), { without: ["gh-auth"] })).rejects.toMatchObject({ message: expect.stringContaining("gh-auth") });
});

test("a home that already has files is never given the creation features", async () => {
  const t = fakeContext({}, [], { "git config --global user.name": "Ada", "git config --global user.email": "ada@example.com" });
  const dir = folder(t.home);
  mkdirSync(homeOf(t), { recursive: true });
  writeFileSync(join(homeOf(t), ".bashrc"), "");
  writeFileSync(join(t.ctx.orcaDir, "projects/app/project-path"), dir + "\n");
  await start(t.ctx, dir, {});
  expect(existsSync(join(homeOf(t), ".gitconfig"))).toBe(false);
  expect(t.output()).not.toContain("Git identity");
});

test("a Mac without a git identity says how to set one", async () => {
  const t = fakeContext();
  await start(t.ctx, folder(t.home), {});
  expect(t.output()).toContain("none on this Mac");
});

test("a stopped container is started in the background, then opens a terminal", async () => {
  const t = fakeContext();
  const dir = folder(t.home);
  t.state.containers.push({ name: "orca-app", labels: T, workspace: dir, home: homeOf(t) });
  await start(t.ctx, dir, {});
  expect(t.calls).toContainEqual(["start", "orca-app"]);
  expect(t.attached[0].slice(-3)).toEqual(["-A", "-s", "1"]);
});

test("with terminals open, it asks which to attach to", async () => {
  const t = fakeContext({}, ["2"]);
  const dir = folder(t.home);
  t.state.containers.push({ name: "orca-app", running: true, labels: T, workspace: dir, home: homeOf(t), terminals: [term("1", "claude", "Fix login"), term("2")] });
  await start(t.ctx, dir, {});
  expect(t.output()).toContain("2 terminals open");
  expect(t.output()).toContain('"Fix login"');
  expect(t.attached[0].slice(-3)).toEqual(["-A", "-s", "2"]);
});

test("the question offers a new terminal first, then the open ones; quitting it opens nothing", async () => {
  const t = fakeContext({}, [null]);
  const dir = folder(t.home);
  t.state.containers.push({ name: "orca-app", running: true, labels: T, workspace: dir, home: homeOf(t), terminals: [term("1")] });
  expect(await start(t.ctx, dir, {})).toBe(0);
  expect(t.output()).toMatch(/New terminal\n {2}1 {2}bash/);
  expect(t.attached).toEqual([]);
});

test("answering with Enter opens a new terminal under the next free name", async () => {
  const t = fakeContext({}, [""]);
  const dir = folder(t.home);
  t.state.containers.push({ name: "orca-app", running: true, labels: T, workspace: dir, home: homeOf(t), terminals: [term("1"), term("3")] });
  await start(t.ctx, dir, {});
  expect(t.attached[0].slice(-1)).toEqual(["2"]);
});

test("--new and --terminal skip the question", async () => {
  const t = fakeContext({}, ["1"]);
  const dir = folder(t.home);
  t.state.containers.push({ name: "orca-app", running: true, labels: T, workspace: dir, home: homeOf(t), terminals: [term("1")] });
  await start(t.ctx, dir, { new: true });
  await start(t.ctx, dir, { terminal: "1" });
  expect(t.attached.map((a) => a[a.length - 1])).toEqual(["2", "1"]);
});

test("a command runs in a new terminal", async () => {
  const t = fakeContext();
  const dir = folder(t.home);
  t.state.containers.push({ name: "orca-app", running: true, labels: T, workspace: dir, home: homeOf(t), terminals: [term("1")] });
  await start(t.ctx, dir, { command: ["claude", "--resume", "abc"] });
  expect(t.attached[0].slice(-7)).toEqual(["new-session", "-s", "2", "--", "claude", "--resume", "abc"]);
});

test("a container from before terminals opens plain shells, and says how to get terminals", async () => {
  const t = fakeContext();
  const dir = folder(t.home);
  t.state.containers.push({ name: "orca-app", running: true, workspace: dir, home: homeOf(t) });
  await start(t.ctx, dir, {});
  expect(t.attached[0]).toEqual(["exec", "-it", "orca-app", "bash"]);
  expect(t.output()).toContain("orca start --fresh");
  t.state.containers[0].running = false;
  await start(t.ctx, dir, {});
  expect(t.attached[1]).toEqual(["start", "-ai", "orca-app"]);
});

test("an image from before terminals makes a container whose shell is its main process", async () => {
  const t = fakeContext({ noTerminals: ["sha256:new"] });
  await start(t.ctx, folder(t.home), {});
  expect(t.attached[0].slice(0, 2)).toEqual(["run", "-it"]);
  expect(t.attached[0].slice(-2)).toEqual(["orca:latest", "bash"]);
  expect(t.output()).toContain("orca update");
});

test("an out-of-date container says what recreating keeps and loses, then opens a terminal", async () => {
  const t = fakeContext({ latest: "sha256:new", created: { "sha256:old": "2026-09-02T09:15:00Z", "sha256:new": "2026-10-21T18:30:00Z" } });
  const dir = folder(t.home);
  t.state.containers.push({ name: "orca-app", image: "sha256:old", labels: T, workspace: dir, home: homeOf(t) });
  await start(t.ctx, dir, {});
  const out = t.output();
  expect(out).toContain("Not on the current image");
  expect(out).toContain("2026-09-02");
  expect(out).toContain("orca stop app, then orca start --fresh");
  // One warning, its fix saying what recreating keeps and resets
  expect(out).toMatch(/! Not on the current image[^\n]*\n  To switch: .*keeps the project folder, ~ .*resets everything else/);
  expect(t.attached[0]).toContain("tmux");
});

test("the update notice leaves out build dates that can't tell the images apart", async () => {
  const t = fakeContext({ latest: "sha256:new", created: { "sha256:old": "2026-10-21T22:08:00Z", "sha256:new": "2026-10-21T22:08:30Z" } });
  const dir = folder(t.home);
  t.state.containers.push({ name: "orca-app", image: "sha256:old", labels: T, workspace: dir, home: homeOf(t) });
  await start(t.ctx, dir, {});
  expect(t.output()).toContain("made from another orca image");
  expect(t.output()).not.toContain("22:08");
});

test("--fresh recreates a stopped container", async () => {
  const t = fakeContext();
  const dir = folder(t.home);
  t.state.containers.push({ name: "orca-app", labels: T, workspace: dir, home: homeOf(t) });
  await start(t.ctx, dir, { fresh: true });
  expect(t.calls).toContainEqual(["rm", "orca-app"]);
  expect(t.calls.filter((c) => c[0] === "run")).toHaveLength(1);
});

test("--fresh refuses while the container is running, saying what stopping it ends", async () => {
  const t = fakeContext();
  const dir = folder(t.home);
  t.state.containers.push({ name: "orca-app", running: true, labels: T, workspace: dir, home: homeOf(t), terminals: [term("1"), term("2")] });
  const err = await start(t.ctx, dir, { fresh: true }).catch((e) => e);
  expect(err.message).toContain("2 terminals open");
  expect(err.fix).toContain("orca stop app");
  expect(t.calls.some((c) => c[0] === "rm")).toBe(false);
});

test("a different folder with the same name is refused rather than sharing a home", async () => {
  const t = fakeContext();
  await start(t.ctx, folder(t.home, "app"), {});
  const other = join(t.home, "elsewhere/app");
  mkdirSync(other, { recursive: true });
  await expect(start(t.ctx, other, {})).rejects.toMatchObject({ message: expect.stringContaining("belongs to") });
});

test("another running container on the same folder is refused", async () => {
  const t = fakeContext();
  const dir = folder(t.home);
  t.state.containers.push({ name: "someone", running: true, workspace: dir, home: "/elsewhere" });
  await expect(start(t.ctx, dir, {})).rejects.toMatchObject({ message: expect.stringContaining("someone") });
});

test("a folder with a pre-migration container and no migrated home points to the migration", async () => {
  const t = fakeContext();
  const dir = folder(t.home);
  t.state.containers.push({ name: "ralph-app", workspace: dir });
  const err = await start(t.ctx, dir, {}).catch((e) => e);
  expect(err.message).toContain("ralph-app");
  expect(err.fix).toContain("orca-migrate.sh");
  expect(t.attached).toHaveLength(0);
});

test("a migration that didn't finish is refused, with how to redo it", async () => {
  const t = fakeContext();
  const dir = folder(t.home);
  t.state.containers.push({ name: "ralph-app", workspace: dir });
  const home = join(t.ctx.orcaDir, "projects", basename(dir), "home");
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, ".bashrc"), "");
  const err = await start(t.ctx, dir, {}).catch((e) => e);
  expect(err.message).toContain("didn't finish");
  expect(err.fix).toContain("rm -r");
  expect(t.attached).toHaveLength(0);
});

test("a finished migration starts the new container", async () => {
  const t = fakeContext();
  const dir = folder(t.home);
  t.state.containers.push({ name: "ralph-app", workspace: dir });
  const record = join(t.ctx.orcaDir, "projects", basename(dir));
  mkdirSync(join(record, "home"), { recursive: true });
  writeFileSync(join(record, "home/.bashrc"), "");
  writeFileSync(join(record, "migrated-from"), "ralph-app\n");
  await start(t.ctx, dir, {});
  expect(t.attached).toHaveLength(1);
});

test("a missing image says to run orca update", async () => {
  const t = fakeContext({ latest: null });
  const err = await start(t.ctx, folder(t.home), {}).catch((e) => e);
  expect(err.fix).toContain("orca update");
});

test("a missing folder is reported", async () => {
  const t = fakeContext();
  await expect(start(t.ctx, join(t.home, "nope"), {})).rejects.toMatchObject({ message: expect.stringContaining("doesn't exist") });
});

test("a folder name Docker can't use is reported", async () => {
  const t = fakeContext();
  const err = await start(t.ctx, folder(t.home, "my app"), {}).catch((e) => e);
  expect(err.message).toContain("my app");
});

test("a project made by orca new starts under its own name, not 'workspace'", async () => {
  const t = fakeContext();
  const record = join(t.ctx.orcaDir, "projects/web");
  mkdirSync(join(record, "workspace"), { recursive: true });
  writeFileSync(join(record, "project-path"), join(record, "workspace") + "\n");
  await start(t.ctx, join(record, "workspace"), {});
  expect(t.calls.find((c) => c[0] === "run")).toContain("orca-web");
});

const TU = { ...T, "orca.up": "1" };

test("up starts a stopped container without a terminal, marked to keep running", async () => {
  const t = fakeContext();
  const dir = folder(t.home);
  t.state.containers.push({ name: "orca-app", labels: TU, workspace: dir, home: homeOf(t) });
  await start(t.ctx, dir, { up: true });
  expect(t.calls).toContainEqual(["start", "orca-app"]);
  expect(t.attached).toEqual([]);
  expect(t.state.containers[0].up).toBe(true);
  expect(t.output()).toContain("app is up: it keeps running, with or without terminals, until orca stop app.");
});

test("up creates a new project's container, with somewhere to mark it, and no terminal", async () => {
  const t = fakeContext();
  await start(t.ctx, folder(t.home), { up: true });
  const run = t.calls.find((c) => c[0] === "run")!;
  // Emptied on every start, so stopping it ends being kept up
  expect(run.join(" ")).toContain("--tmpfs /run/orca:mode=1777");
  expect(t.attached).toEqual([]);
  expect(t.state.containers[0].up).toBe(true);
});

test("exiting the last terminal stops the container, saying so and how to keep it running", async () => {
  const t = fakeContext();
  const dir = folder(t.home);
  t.state.containers.push({ name: "orca-app", running: true, labels: TU, workspace: dir, home: homeOf(t) });
  await start(t.ctx, dir, {});
  expect(t.output()).toContain("That was app's last terminal, so it's stopping. To keep it running without terminals: orca up ~/dev/app");
  expect(t.state.containers[0].running).toBe(false);
});

test("leaving a terminal says nothing about stopping while it's kept up or others are open", async () => {
  for (const c of [{ up: true }, { terminals: [term("1")] }]) {
    const t = fakeContext();
    const dir = folder(t.home);
    t.state.containers.push({ name: "orca-app", running: true, labels: TU, workspace: dir, home: homeOf(t), ...c });
    await start(t.ctx, dir, { new: true });
    expect(t.output()).not.toContain("stopping");
    expect(t.state.containers[0].running).toBe(true);
  }
});

test("a container Docker can't run a command in isn't opened: it says it isn't ready, with Docker's message, and what to do", async () => {
  const t = fakeContext();
  const dir = folder(t.home);
  t.state.containers.push({ name: "orca-app", running: true, labels: TU, workspace: dir, home: homeOf(t), terminals: [term("1")], refusesExec: true });
  await expect(start(t.ctx, dir, {})).rejects.toMatchObject({
    message: expect.stringContaining("orca-app isn't ready: Docker couldn't run a command in it (OCI runtime exec failed"),
    fix: expect.stringMatching(/^Try: orca stop app, then orca start again\. If it still isn't ready: Restart Docker Desktop.*To work meanwhile: orca fallback$/),
  });
  expect(t.attached).toHaveLength(0);
});

test("a container without a folder orca mounts in it isn't opened, saying which and where it's from", async () => {
  const t = fakeContext();
  const dir = folder(t.home);
  t.state.containers.push({ name: "orca-app", running: true, labels: TU, workspace: dir, home: homeOf(t), missing: ["/home/node"] });
  await expect(start(t.ctx, dir, {})).rejects.toMatchObject({
    message: expect.stringContaining("orca-app isn't ready: /home/node (~/.orca/projects/app/home on this Mac) isn't there inside it"),
    // Running out of open files is what makes folders vanish, so freeing them comes first
    fix: expect.stringMatching(/^Free file sharing's open files: .*drop_caches.*If that doesn't help: orca stop app, then orca start again/),
  });
  expect(t.attached).toHaveLength(0);
});

function proxyBroken(answers: string[] = []) {
  const t = fakeContext({}, answers);
  const record = join(t.ctx.orcaDir, "projects/web");
  mkdirSync(join(record, "home"), { recursive: true });
  writeFileSync(join(record, "project-path"), folder(t.home, "web") + "\n");
  writeFileSync(join(record, "forwards"), "3000\n");
  t.state.containers.push({ name: "orca-proxy", running: true, labels: { "orca.proxy": "true", "orca.port": "7320", "orca.ports": "" }, networks: [], refusesExec: true });
  return t;
}

test("a forwards proxy that fails says what failed and what skipping it means, and starts on a yes", async () => {
  const t = proxyBroken([""]);
  await start(t.ctx, folder(t.home), {});
  expect(t.output()).toContain("The forwards proxy couldn't be brought up to date: docker exec failed: OCI runtime exec failed");
  expect(t.output()).toContain("app itself is unaffected");
  expect(t.attached).toHaveLength(1);
});

test("a no to starting without the proxy stops with its error", async () => {
  const t = proxyBroken(["n"]);
  await expect(start(t.ctx, folder(t.home), {})).rejects.toMatchObject({ message: expect.stringContaining("docker exec failed") });
  expect(t.attached).toHaveLength(0);
});

test("with no one to ask, a failing proxy stops the start with its error", async () => {
  const t = proxyBroken();
  await expect(start(t.ctx, folder(t.home), {})).rejects.toMatchObject({ message: expect.stringContaining("docker exec failed") });
});

test("a project network that can't be made is skipped on a yes: a new container goes on Docker's default network", async () => {
  const t = fakeContext({ failing: ["network create"] }, [""]);
  await start(t.ctx, folder(t.home), {});
  expect(t.output()).toContain("app's own network couldn't be set up: docker network failed");
  expect(t.output()).toContain("the next orca start tries again");
  const run = t.calls.find((c) => c[0] === "run")!;
  expect(run).not.toContain("--network");
  expect(t.attached).toHaveLength(1);
});

test("a project network that can't be made stops the start with no one to ask", async () => {
  const t = fakeContext({ failing: ["network create"] });
  await expect(start(t.ctx, folder(t.home), {})).rejects.toMatchObject({ message: expect.stringContaining("docker network failed") });
  expect(t.calls.some((c) => c[0] === "run")).toBe(false);
});

test("box settings that can't be applied are skipped on a yes, saying what it starts with", async () => {
  const t = fakeContext({ failing: ["update"] }, [""]);
  const dir = folder(t.home);
  t.state.containers.push({ name: "orca-app", running: true, labels: TU, workspace: dir, home: homeOf(t), memory: 4 * 1024 ** 3, cpus: 2 });
  await start(t.ctx, dir, { new: true });
  expect(t.output()).toContain("couldn't be applied");
  expect(t.output()).toContain("the memory and CPUs it has (4 GB of memory, 2 CPUs)");
  expect(t.attached).toHaveLength(1);
});

test("--image makes a new container from that image, downloading a published one first", async () => {
  const t = fakeContext({ published: { "2026-11-20-abc1234": "sha256:old" } });
  await start(t.ctx, folder(t.home), { image: "2026-11-20-abc1234" });
  expect(t.attached[0]).toEqual(["pull", "ghcr.io/orca-infra/orca:2026-11-20-abc1234"]);
  expect(t.state.containers[0].image).toBe("sha256:old");
  // The current image stays as it was
  expect(t.state.latest).toBe("sha256:new");
});

test("--image previous with none kept says so, and makes nothing", async () => {
  const t = fakeContext();
  await expect(start(t.ctx, folder(t.home), { image: "previous" })).rejects.toMatchObject({ message: expect.stringContaining("no previous image") });
  expect(t.state.containers).toHaveLength(0);
});

test("--image on an existing container says it applies when one is made, and how to remake it", async () => {
  const t = fakeContext();
  const dir = folder(t.home);
  t.state.containers.push({ name: "orca-app", running: true, labels: TU, workspace: dir, home: homeOf(t), image: "sha256:new" });
  await expect(start(t.ctx, dir, { image: "previous" })).rejects.toMatchObject({
    message: expect.stringContaining("--image applies when a container is made"),
    fix: "To remake it from that image (keeps the folder and the home): orca stop app, then orca start --fresh --image previous ~/dev/app",
  });
});

test("--fresh --image remakes a container from that image, keeping the home", async () => {
  const t = fakeContext({ tags: { "orca:previous": "sha256:old" } });
  const dir = folder(t.home);
  mkdirSync(homeOf(t), { recursive: true });
  writeFileSync(join(homeOf(t), ".bashrc"), "");
  t.state.containers.push({ name: "orca-app", labels: TU, workspace: dir, home: homeOf(t), image: "sha256:new" });
  await start(t.ctx, dir, { fresh: true, image: "previous" });
  expect(t.state.containers.find((c) => c.name === "orca-app")!.image).toBe("sha256:old");
  expect(existsSync(join(homeOf(t), ".bashrc"))).toBe(true);
});

test("makeOnly makes the container stopped, without a terminal", async () => {
  const t = fakeContext();
  await start(t.ctx, folder(t.home), { makeOnly: true });
  expect(t.calls.some((c) => c[0] === "create")).toBe(true);
  expect(t.state.containers[0].running).toBe(false);
  expect(t.attached).toHaveLength(0);
});

test("keeping running a new container from an image before terminals refuses, rather than attaching a shell", async () => {
  const t = fakeContext({ noTerminals: ["sha256:new"] });
  await expect(keepRunning(t.ctx, folder(t.home))).rejects.toMatchObject({ message: expect.stringContaining("can't be kept running without one") });
  expect(t.attached).toHaveLength(0);
});
