import { expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { keepRunning, start } from "../../commands/start";
import { stop } from "../../commands/stop";
import { status } from "../../commands/status";
import { list } from "../../commands/list";
import { doctor } from "../../commands/doctor";
import { createApi } from "../../server/api";
import { fakeContext } from "../support/fake";

// What's inside a container is the user's: some hold sensitive data of unknown shape. orca's
// logs record what orca did, never what runs in a container, its output, its files or its
// terminals. So a marker is put in everything that comes from inside (every exec's output, the
// terminals' commands, hosts and titles, a session title in the home) and in Docker's own words,
// every path that logs is run, and no log may contain it anywhere.
const C = "CANARY7f3a";

/** Every log file under orca's folder, whatever its name or place */
function logs(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .map((f) => join(dir, f))
    .filter((f) => /\.log(\.\d+)?$/.test(f) && statSync(f).isFile());
}

test("nothing from inside a container, nor Docker's words, reaches any of orca's logs", async () => {
  const t = fakeContext({ canary: C });
  const dir = join(t.home, "dev", "app");
  mkdirSync(dir, { recursive: true });
  await keepRunning(t.ctx, dir);
  const c = t.state.containers.find((x) => x.name === "orca-app")!;
  c.terminals = [`1|0|1792722000|vim ${C}-cmd|${C}-host|${C}-title`];
  const sessions = join(t.ctx.orcaDir, "projects/app/home/.claude/projects/-workspace");
  mkdirSync(sessions, { recursive: true });
  writeFileSync(join(sessions, "11111111-2222-3333-4444-555555555555.jsonl"), JSON.stringify({ type: "ai-title", aiTitle: `${C}-session` }) + "\n");

  // Every path that logs: commands, the dashboard's routes, and failures of each kind
  await start(t.ctx, dir, { terminal: "1" });
  await status(t.ctx);
  await list(t.ctx, {});
  await list(t.ctx, { json: true });
  await doctor(t.ctx, {});
  await doctor(t.ctx, { json: true });
  const api = createApi(t.ctx, { orca: "/usr/local/bin/orca", version: "test" });
  const get = (path: string) => api(new Request(`http://127.0.0.1:7321${path}`));
  const post = (path: string) => api(new Request(`http://127.0.0.1:7321${path}`, { method: "POST", body: "{}", headers: { "content-type": "application/json" } }));
  for (const path of ["/api/info", "/api/projects", "/api/sessions", "/api/projects/app", "/api/doctor"]) await get(path);

  c.missing = ["/home/node"];
  await start(t.ctx, dir, { terminal: "1" }).catch(() => {});
  await doctor(t.ctx, {});
  await get("/api/doctor");
  c.missing = undefined;
  c.refusesExec = true;
  await start(t.ctx, dir, { terminal: "1" }).catch(() => {});
  c.refusesExec = false;
  t.state.failing = ["stop orca-app", `exec orca-app`];
  await stop(t.ctx, "app", { yes: true }).catch(() => {});
  await post("/api/projects/app/stop");
  t.state.failing = [];
  await stop(t.ctx, "app", { yes: true });

  // The marker was live: orca read it from inside, and showed it where it belongs (the terminal)
  expect(t.output()).toContain(`${C}-title`);
  const found = logs(t.ctx.orcaDir);
  expect(found.length).toBeGreaterThan(0);
  for (const f of found) expect({ file: f.slice(t.ctx.orcaDir.length), leaks: readFileSync(f, "utf8").includes(C) }).toEqual({ file: f.slice(t.ctx.orcaDir.length), leaks: false });
});
