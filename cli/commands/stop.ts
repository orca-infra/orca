import { OrcaError } from "../errors";
import { type Context } from "../context";
import type { Outcome } from "../shared/kinds";
import { docker } from "../docker";
import { loadProjects } from "../projects";
import { hasTerminals } from "../compat";
import { describe, listTerminals } from "../terminals";

/** Stops a project's container, after saying which terminals that ends; its outcome. */
export async function stop(ctx: Context, name: string, opts: { yes?: boolean }): Promise<Extract<Outcome, { kind: "stopped" | "not-running" | "not-stopped" }>> {
  const projects = await loadProjects(ctx);
  const p = projects.find((x) => x.name === name);
  if (!p) throw new OrcaError(`There's no project named "${name}".`, `Projects: ${projects.map((x) => x.name).join(", ") || "none yet"}`);
  if (!p.container?.running) {
    return { kind: "not-running", project: name };
  }
  const open = hasTerminals(p.container) ? await listTerminals(ctx, p.container.name) : [];
  if (open.length) {
    ctx.say(`Stopping ${name} ends its ${open.length === 1 ? "terminal" : `${open.length} terminals`}, and whatever runs in them:`);
    for (const t of open) ctx.say(`  ${describe(t)}`);
    ctx.say("Claude conversations in them can be continued later with claude --resume.");
    if (!opts.yes) {
      if (!ctx.ask) throw new OrcaError("Stopping needs confirmation, and there's no terminal to ask on.", `Run it with --yes: orca stop ${name} --yes`);
      if (!/^y(es)?$/i.test((await ctx.ask(`Stop ${name}? [y/N] `)).trim())) {
        return { kind: "not-stopped", project: name };
      }
    }
  }
  await docker(ctx, ["stop", p.container.name]);
  return { kind: "stopped", project: name };
}
