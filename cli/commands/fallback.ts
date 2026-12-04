import { existsSync, statSync } from "node:fs";
import { basename, resolve } from "node:path";
import { OrcaError } from "../errors";
import { type Context } from "../context";
import { ensureImage } from "../images";
import { fallbackName } from "../names";
import { homeDir } from "../state";
import { listContainers } from "../containers";
import { hasHome, projectAt } from "../records";
import { mounts, WORKSPACE } from "../container-spec";
import type { Plain } from "../boxes";

/** The kinds of plain container orca fallback runs */
export const KINDS = {
  home: "Your folder and home: for when orca's own machinery is what's broken",
  "fresh-home": "Your folder, a fresh home: for when something in the home is (log in again inside)",
  "no-folders": "No folders from the Mac: for when the container can't see them (work from a clone)",
} as const;
export type Kind = keyof typeof KINDS;

/** The one place a fallback's plain container is described: run, and printed for pasting */
export function fallbackPlain(f: { kind: Kind; folder: string; home: string | null; image: string; name: string; command?: string[] }): Plain {
  // A kept container's main process is always a shell, so going back in opens it as it was left
  if (f.kind === "no-folders") return { name: f.name, mounts: [], image: f.image, command: ["bash"] };
  const command = f.command?.length ? f.command : ["bash"];
  const mounted = mounts({ folder: f.folder, home: f.home ?? "" }).filter((m) => m.target === WORKSPACE || f.kind === "home");
  return { name: null, mounts: mounted, image: f.image, command };
}

/**
 * A plain container to work in when orca's usual one doesn't work: one run of the runtime's, with none
 * of orca's terminals, proxy or networks. Prints the command first, so it can be pasted when
 * even this doesn't run. `command` runs in place of a shell.
 */
export async function fallback(ctx: Context, path: string, opts: { kind?: string; image?: string; command?: string[] }): Promise<number> {
  const folder = resolve(path);
  const project = projectAt(ctx, folder);
  const home = project ? homeDir(ctx, project) : null;
  const withHome = project !== null && hasHome(ctx, project);

  let kind = opts.kind as Kind | undefined;
  if (kind !== undefined && !(kind in KINDS)) throw new OrcaError(`There's no fallback "${kind}".`, `Choose one of: ${Object.keys(KINDS).join(", ")}`);
  if (!kind) {
    if (!ctx.choose) throw new OrcaError("Choosing a fallback needs a terminal.", `Name it: orca fallback --kind ${Object.keys(KINDS).join("|")}`);
    const options = (Object.keys(KINDS) as Kind[]).filter((k) => k !== "home" || withHome).map((k) => ({ label: KINDS[k], value: k }));
    const answer = await ctx.choose("Which plain container?", options);
    if (answer === null) return 0;
    kind = answer as Kind;
  }
  if (kind === "home" && !withHome) throw new OrcaError(`${folder} has no orca home to use.`, "Use a fresh one: orca fallback --kind fresh-home");
  if (kind !== "no-folders" && !(existsSync(folder) && statSync(folder).isDirectory())) throw new OrcaError(`${folder} isn't a folder.`);

  const { ref } = await ensureImage(ctx, opts.image ?? "current");
  // Kept when it exits, since the work is in it until pushed
  const name = fallbackName(project ?? basename(folder));
  if (kind === "no-folders" && (await listContainers(ctx)).some((c) => c.name === name)) {
    ctx.say(`Back into ${name}, as you left it. ${ctx.boxes.command} rm ${name} removes it once your work is pushed.`);
    if (!opts.command?.length) return ctx.boxes.resume(name);
    await ctx.boxes.start(name);
    return ctx.boxes.shell(name, opts.command);
  }
  if (kind === "no-folders") ctx.say("In it: gh auth login, then cd ~ && gh repo clone <owner>/<repo>, then claude. Push before you're done; exiting keeps it, and orca fallback goes back in.");
  if (kind === "fresh-home") ctx.say("A fresh home: log in to Claude and gh inside. It's thrown away when you exit; your folder isn't.");
  const plain = fallbackPlain({ kind, folder, home, image: ref, name, command: opts.command });
  ctx.say(`Running (to paste if orca won't run): ${ctx.boxes.plainCommand(plain)}`);
  if (kind === "no-folders" && opts.command?.length) {
    // Its shell keeps it going in the background; the command runs beside it
    await ctx.boxes.plain(plain, "background");
    return ctx.boxes.shell(name, opts.command);
  }
  return ctx.boxes.plain(plain, "here");
}
