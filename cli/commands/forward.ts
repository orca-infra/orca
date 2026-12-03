import { readConfig } from "../config";
import { OrcaError } from "../errors";
import { tilde, type Context } from "../context";
import type { Outcome } from "../shared/kinds";
import { syncProxy, trustCommand } from "../proxy";
import { containerName } from "../names";
import { caFile } from "../state";
import { listContainers } from "../containers";
import { recordNames } from "../records";
import { type Address, allForwards, type Forward, innerPort, parseAddress, pointsHere, readForwards, urlFor, writeForwards } from "../forwards";

/** `url` adds an address for the port being added; `remove` is a port (the whole forward) or one address. */
export type ForwardOptions = { project: string; add?: number; url?: string; remove?: number | string };

/** Adds, removes or lists a project's forwards, then brings the proxy in line. */
export async function forward(ctx: Context, opts: ForwardOptions): Promise<Outcome> {
  const names = recordNames(ctx);
  if (!names.includes(opts.project))
    throw new OrcaError(`There's no project named "${opts.project}".`, `Projects: ${names.join(", ") || "none yet"}`);
  const port = opts.add ?? (typeof opts.remove === "number" ? opts.remove : undefined);
  if (port !== undefined && (!Number.isInteger(port) || port < 1 || port > 65535))
    throw new OrcaError(`"${port}" isn't a port: use a number from 1 to 65535.`);
  if (opts.url !== undefined && opts.add === undefined) throw new OrcaError("Give the port the URL goes to.", `orca forward <port> --url ${opts.url}`);

  const project = opts.project;
  const current = readForwards(ctx, project);

  if (opts.add !== undefined) {
    const add = opts.add;
    const existing = current.find((f) => f.port === add);
    const address = opts.url === undefined ? null : checkAddress(ctx, opts.project, add, parseAddress(opts.url));
    if (existing && (!address || address.url === urlFor(ctx, add, opts.project) || existing.urls.includes(address.url))) {
      return { kind: "already-forwarded", project, port: add, url: address?.url ?? urlFor(ctx, add, project) };
    }
    const next = existing
      ? current.map((f) => (f.port === add ? { ...f, urls: [...f.urls, address!.url] } : f))
      : [...current, { port: add, urls: address ? [address.url] : [] }];
    await change(ctx, opts.project, current, next);
    if (address) await advise(ctx, address);
    const container = (await listContainers(ctx)).find((c) => c.name === containerName(opts.project));
    if (!container?.running) ctx.warn({ kind: "forward-not-running", project });
    return { kind: "forwarded", project, port: add, url: existing ? null : urlFor(ctx, add, project), extra: address?.url ?? null };
  }

  if (typeof opts.remove === "string") {
    const url = parseAddress(opts.remove).url;
    const f = current.find((x) => x.urls.includes(url));
    if (!f) return { kind: "no-forward-at", project, url };
    await change(ctx, opts.project, current, current.map((x) => (x === f ? { ...x, urls: x.urls.filter((u) => u !== url) } : x)));
    return { kind: "url-removed", project, url, port: f.port, still: urlFor(ctx, f.port, project) };
  }

  if (opts.remove !== undefined) {
    const f = current.find((x) => x.port === opts.remove);
    if (!f) return { kind: "no-forward-for", project, port: opts.remove };
    await change(ctx, project, current, current.filter((x) => x !== f));
    return { kind: "forward-removed", project, port: f.port, urls: [urlFor(ctx, f.port, project), ...f.urls], proxyStopped: allForwards(ctx).length === 0 };
  }

  for (const u of current.flatMap((f) => f.urls)) await advise(ctx, parseAddress(u), { trust: false });
  // The list is the outcome
  return { kind: "forwards", project, forwards: current.map((f) => ({ port: f.port, url: urlFor(ctx, f.port, project), urls: f.urls })) };
}

/** Records the change and brings the proxy in line; if the proxy can't take it, puts things back as they were. */
async function change(ctx: Context, project: string, before: Forward[], after: Forward[]) {
  writeForwards(ctx, project, after);
  try {
    await syncProxy(ctx);
  } catch (e) {
    writeForwards(ctx, project, before);
    await syncProxy(ctx).catch(() => {});
    throw e;
  }
}

/** Refuses an address the proxy couldn't serve, or that another forward already has. */
function checkAddress(ctx: Context, project: string, port: number, a: Address): Address {
  const { servePort } = readConfig(ctx);
  if (a.port === servePort) throw new OrcaError(`Port ${a.port} is the dashboard's (servePort), so ${a.url} can't be a forward.`, "Use a URL with another port.");
  if (a.https && innerPort(ctx, a.port) === 80)
    throw new OrcaError(`Port ${a.port} serves forwards over plain HTTP, so ${a.url} can't be HTTPS on it.`, "Use http:// with that port, or another port.");
  for (const f of allForwards(ctx)) {
    const owner = `${f.project}:${f.port}`;
    const mine = f.project === project && f.port === port;
    for (const url of [urlFor(ctx, f.port, f.project), ...f.urls]) {
      const other = parseAddress(url);
      if (url === a.url && !mine) throw new OrcaError(`${a.url} already goes to ${owner}.`, `Remove it there first: orca forward --remove ${a.url} --project ${f.project}`);
      if (other.port === a.port && other.https !== a.https)
        throw new OrcaError(`Port ${a.port} already serves ${url} (${owner}), so ${a.url} can't use it too: one port is either HTTP or HTTPS.`, "Use a URL with another port.");
    }
  }
  return a;
}

/** What still has to be done outside orca for an address to open: pointing its name here, trusting its certificate. */
async function advise(ctx: Context, a: Address, opts: { trust: boolean } = { trust: true }) {
  if (!(await pointsHere(ctx, a.host))) {
    ctx.warn({ kind: "host-elsewhere", host: a.host, url: a.url });
  }
  if (a.https && opts.trust) {
    const command = trustCommand(ctx);
    ctx.say(`Its certificate is from orca's own certificate authority; browsers warn until this Mac trusts it.`);
    ctx.say(command ? `If it doesn't yet, run once:  ${command}` : `If it doesn't yet, add ${tilde(ctx, caFile(ctx))} to its trusted certificates.`);
  }
}
