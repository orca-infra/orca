import { OrcaError } from "../errors";
import { tilde, type Context } from "../context";
import { built, ensureImage, type Image, inspectImage, makeCurrent, publishedTags } from "../images";
import { loadProjects, type Project } from "../projects";

import { start } from "./start";
import { style, table, type Cell } from "../style";
import { CURRENT_IMAGE, PREVIOUS_IMAGE, REGISTRY_IMAGE } from "../names";

const SHOWN = 10;

/** The current image, the previous one, which image each project is on, and the published ones: tables, the usual case minimal and what differs in yellow */
export async function imageLs(ctx: Context): Promise<void> {
  const [current, previous, projects, published] = await Promise.all([
    inspectImage(ctx, CURRENT_IMAGE),
    inspectImage(ctx, PREVIOUS_IMAGE),
    loadProjects(ctx),
    publishedTags(ctx),
  ]);
  const paint = style(ctx.color);
  const on = (image: Image | null) => (image ? projects.filter((p) => p.container?.image === image.id).map((p) => p.name) : []);
  const users = (image: Image | null) => on(image).join(", ") || "-";

  for (const l of table(ctx.color, ["IMAGE", "BUILT", "USED BY"], [
    ["current", current ? built(current) : { text: "none yet (get it: orca update)", format: "yellow" }, current ? users(current) : ""],
    ["previous", previous ? built(previous) : "-", previous ? users(previous) : "-"],
  ]))
    ctx.say(l);

  // Each project's container: on the current image (the usual) or, with its date, on another
  const made = projects.filter((p) => p.container);
  if (made.length) {
    ctx.say();
    const rows: Cell[][] = [];
    for (const p of made) {
      const id = p.container!.image;
      if (id === current?.id) rows.push([p.name, "current", "-"]);
      else if (id === previous?.id) rows.push([p.name, { text: "previous", format: "yellow" }, built(previous)]);
      else rows.push([p.name, { text: "older", format: "yellow" }, built(await inspectImage(ctx, id))]);
    }
    for (const l of table(ctx.color, ["PROJECT", "IMAGE", "BUILT"], rows)) ctx.say(l);
  }

  ctx.say();
  if (!published) {
    ctx.warn({ text: `Published: couldn't be read from ${REGISTRY_IMAGE} (offline?).` });
    return;
  }
  const rows: Cell[][] = [];
  for (const tag of published.slice(0, SHOWN)) {
    const here = await inspectImage(ctx, `${REGISTRY_IMAGE}:${tag}`);
    rows.push([tag, here?.id === current?.id ? { text: "current", format: "green" } : here?.id === previous?.id ? "previous" : here ? "pulled" : "-"]);
  }
  for (const l of table(ctx.color, ["PUBLISHED", "ON THIS MAC"], rows)) ctx.say(l);
  if (published.length > SHOWN) ctx.say(paint("dim", `and ${published.length - SHOWN} older`));
  ctx.say();
  ctx.say(`Switch: orca image use <published|previous>; one project: orca start --fresh --image <published>`);
}

/**
 * Makes an image the current one (keeping the one it replaces as previous), then offers to remake
 * the stopped projects' containers on it; running ones get the commands, since that ends terminals.
 */
export async function imageUse(ctx: Context, name: string): Promise<void> {
  const { image } = await ensureImage(ctx, name);
  if (!(await makeCurrent(ctx, image))) {
    ctx.say(`That's already the current image (built ${built(image)}).`);
    return;
  }
  ctx.say(`Current image: built ${built(image)}. The one it replaces is kept: orca image use previous goes back to it.`);

  const elsewhere = (await loadProjects(ctx)).filter((p) => p.container && p.folder && p.container.image !== image.id);
  if (!elsewhere.length) return;
  const stopped = elsewhere.filter((p) => !p.container!.running);
  const running = elsewhere.filter((p) => p.container!.running);
  ctx.say(`Containers switch when they're remade (that keeps the folder and the home). Not on it yet: ${elsewhere.map((p) => p.name).join(", ")}`);
  for (const p of running) ctx.say(`  ${p.name} is running; stopping it ends its terminals: orca stop ${p.name}, then orca start --fresh ${tilde(ctx, p.folder!)}`);
  if (!stopped.length) return;
  if (!ctx.ask) {
    for (const p of stopped) ctx.say(`  ${p.name}: orca start --fresh ${tilde(ctx, p.folder!)}`);
    return;
  }
  if (!/^(y(es)?)?$/i.test((await ctx.ask(`Remake the stopped ones now (${stopped.map((p) => p.name).join(", ")})? [Y/n] `)).trim())) return;
  for (const p of stopped) await remake(ctx, p);
}

async function remake(ctx: Context, p: Project) {
  try {
    await start(ctx, p.folder!, { fresh: true, makeOnly: true });
  } catch (e) {
    ctx.warn({ text: `${p.name} wasn't remade: ${e instanceof Error ? e.message : String(e)}`, fix: e instanceof OrcaError ? e.fix : undefined });
  }
}
