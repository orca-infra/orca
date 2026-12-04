// The code's structure, checked: what may import what, and where the one way of doing each
// thing lives. Two kinds of rule are here. The principles (no cycles, layers, one owner for each
// thing, a pure shared/) hold as long as the design does. The particulars (which module owns
// what, the patterns that recognize it) are today's design: when a change only goes around one,
// use the owner; when the design itself should change, change the rule on purpose, and say why.
import { expect, test } from "bun:test";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { Glob } from "bun";
import { CURRENT } from "../../compat";
import { mounts } from "../../container-spec";
import { CREATION } from "../../creation";
import { LABELS } from "../../names";
import { WORKSPACE_FILE } from "../../workspace-file";

const CLI = join(import.meta.dir, "../..");
const files = [...new Glob("**/*.{ts,tsx}").scanSync(CLI)].filter((f) => !f.startsWith("test/"));
const moduleOf = (f: string) => f.replace(/\.tsx?$/, "");
const modules = new Set(files.map(moduleOf));
// Without a #! line, which the parser doesn't take
const source = (f: string) => readFileSync(join(CLI, f), "utf8").replace(/^#!.*\n/, "");
const transpiler = new Bun.Transpiler({ loader: "tsx" });
/** The code as it runs: without comments or types, so the rules see what code does, not what comments mention */
const code = (f: string) => transpiler.transformSync(source(f));

/** Lowest first: a module may load modules only from its own layer or below. shared/ is pure, for the browser too */
const LAYERS = ["shared", "core", "ui", "commands", "server", "entry"] as const;
/** Folders of cli/, and the layer each is; a new one needs a place here */
const FOLDERS: Record<string, (typeof LAYERS)[number] | "web"> = { shared: "shared", runtimes: "core", ui: "ui", commands: "commands", server: "server", web: "web" };
function layerOf(m: string): (typeof LAYERS)[number] | "web" {
  if (m === "orca" || m === "build") return "entry";
  if (!m.includes("/")) return "core";
  const layer = FOLDERS[m.split("/")[0]];
  if (!layer) throw new Error(`cli/${m.split("/")[0]}/ has no layer: add it to FOLDERS in architecture.test.ts`);
  return layer;
}

/** Each module's local imports that load at runtime (every form: import, export … from, import(), require), as Bun's parser finds them */
const imports = new Map<string, string[]>();
/** And its packages (node:fs, react, …) */
const packages = new Map<string, string[]>();
const unknown: string[] = [];
for (const f of files) {
  const all = transpiler.scanImports(source(f)).map((i) => i.path);
  packages.set(moduleOf(f), all.filter((p) => !p.startsWith(".")));
  const local = all
    .filter((p) => p.startsWith("."))
    .filter((p) => !p.endsWith(".html") && !p.endsWith(".css"));
  imports.set(
    moduleOf(f),
    local.map((p) => {
      const path = normalize(join(dirname(moduleOf(f)), p)).replace(/\.(tsx?|jsx?)$/, "");
      // A folder's import is its index
      const target = modules.has(path) ? path : `${path}/index`;
      if (!modules.has(target)) unknown.push(`${f} → ${p}`);
      return target;
    }),
  );
}

test("every local import is of a module the rules know", () => {
  expect(unknown).toEqual([]);
});

test("no module imports, even indirectly, one that imports it back", () => {
  const cycles: string[] = [];
  const state = new Map<string, "visiting" | "done">();
  const visit = (m: string, path: string[]) => {
    if (state.get(m) === "done") return;
    if (state.get(m) === "visiting") return void cycles.push([...path.slice(path.indexOf(m)), m].join(" → "));
    state.set(m, "visiting");
    for (const d of imports.get(m) ?? []) visit(d, [...path, m]);
    state.set(m, "done");
  };
  for (const m of imports.keys()) visit(m, []);
  expect(cycles).toEqual([]);
});

test(`modules import only from their own layer or below (${LAYERS.join(" < ")})`, () => {
  const upward = [...imports].flatMap(([m, deps]) => {
    const own = layerOf(m);
    if (own === "web") return [];
    return deps.filter((d) => {
      const theirs = layerOf(d);
      return theirs === "web" || LAYERS.indexOf(theirs) > LAYERS.indexOf(own);
    }).map((d) => `${m} → ${d}`);
  });
  expect(upward).toEqual([]);
});

/** Every local module a file names in an import or export, types included (the parser above sees only what loads at runtime) */
const named = (f: string) =>
  [...source(f).matchAll(/^\s*(?:import|export)\b[^;]*?from\s+["'](\.[^"']+)["']/gm)].map((m) => {
    const path = normalize(join(dirname(moduleOf(f)), m[1])).replace(/\.(tsx?|jsx?)$/, "");
    return modules.has(path) ? path : `${path}/index`;
  });

test("the web UI knows only itself and shared/, types included: the contract (shared/views.ts) is all it sees of the server", () => {
  const outside = files.filter((f) => layerOf(moduleOf(f)) === "web").flatMap((f) => named(f).filter((d) => !["web", "shared"].includes(layerOf(d))).map((d) => `${f} → ${d}`));
  expect(outside).toEqual([]);
});

test("shared/ knows only itself, types included: the contract owns its shapes", () => {
  const outside = files.filter((f) => layerOf(moduleOf(f)) === "shared").flatMap((f) => named(f).filter((d) => layerOf(d) !== "shared").map((d) => `${f} → ${d}`));
  expect(outside).toEqual([]);
});

test("shared/ is pure: it loads nothing but itself, not even Node's modules, so the browser can use it", () => {
  const pure = [...imports].filter(([m]) => layerOf(m) === "shared");
  expect(pure.flatMap(([m, deps]) => deps.filter((d) => layerOf(d) !== "shared").map((d) => `${m} → ${d}`))).toEqual([]);
  expect(pure.flatMap(([m]) => (packages.get(m) ?? []).map((d) => `${m} → ${d}`))).toEqual([]);
  // Nor reaches a runtime some other way: Node's or Bun's, the browser's, or an import made at run time
  const runtime = /\b(Bun|process|require|document|window|globalThis)\b|import\.meta|\bimport\(/;
  expect(pure.map(([m]) => m).filter((m) => runtime.test(code(`${m}.ts`)))).toEqual([]);
});

test("what orca tells the user is facts in shared/kinds.ts, types only; each side words every kind in one module of its own", () => {
  // No wording in the contract: the kinds compile to nothing
  expect(code("shared/kinds.ts").trim()).toBe("");
  // The command line's words and the page's, each a record over the kinds (the compiler checks each is complete)
  const wording = files.filter((f) => moduleOf(f) !== "shared/kinds" && /\bWording</.test(source(f))).map(moduleOf).sort();
  expect(wording).toEqual(["ui/words", "web/lib/words"]);
});

/** Things only one module does: what, its owner (and any other module allowed), and code that does it */
const labels = Object.values(LABELS).map((l) => l.replace(".", "\\.")).join("|");
const OWNED: { what: string; owners: string[]; pattern: RegExp; within?: "web" }[] = [
  // The box interface (boxes.ts) is how everything else reaches the runtime: only its adapters
  // (runtimes/) make a runtime's commands, and only docker.ts runs the docker command, which the
  // adapters that speak Docker's API point at their engine
  { what: "running the docker command (an adapter uses docker(), probe() or attach())", owners: ["docker", "runtimes/podman"], pattern: /spawn\(\s*\[\s*["'`]docker["'`]|\.cli\.(run|attach)\(/ },
  { what: "using the docker command's module (go through the box interface, ctx.boxes)", owners: ["runtimes/engine", "real-context"], pattern: /from\s*["'](\.\.?\/)+docker["']/ },
  { what: "making a runtime's commands (use the box interface, ctx.boxes)", owners: ["runtimes/engine", "docker", "runtimes/docker-desktop", "runtimes/podman"], pattern: /\[\s*["'`](exec|run|create|start|stop|rm|update|ps|inspect|network|stats|info|pull|tag|image|version|desktop|machine|podman)["'`]\s*,/ },
  { what: "making a path under ~/.orca (use state.ts)", owners: ["state", "real-context"], pattern: /\borcaDir\b|ORCA_DIR|homedir\(|["'`]\.orca\b/ },
  { what: "writing a Docker label (use LABELS)", owners: ["names"], pattern: new RegExp(`(${labels})\\b|label=orca\\.`) },
  { what: "naming a Docker object or image (use names.ts)", owners: ["names"], pattern: /orca:(latest|previous)\b|["'`]orca-(net|proxy|fallback)\b/ },
  { what: "writing orca's logs (use ctx.log with an event from log.ts)", owners: ["log", "state", "commands/recovery"], pattern: /\b(logFile|projectLogFile)\b/ },
  { what: "naming what orca runs in a container (use in-container.ts)", owners: ["in-container"], pattern: /orca-ran\b/ },
  { what: "naming where folders are mounted (use container-spec.ts)", owners: ["container-spec"], pattern: /["'`]\/(workspace|home\/node)\b/ },
  { what: "talking to the server from the page (use useAction and the queries in lib/api.ts)", owners: ["web/lib/api"], pattern: /\bfetch\(|\buse(Mutation|Query)\b/, within: "web" },
];
for (const { what, owners, pattern, within } of OWNED)
  test(`only ${owners[0]}.ts does this: ${what}`, () => {
    // The rule is live: its owner does what it describes
    expect(pattern.test(code(`${owners[0]}.ts`))).toBe(true);
    const scope = files.filter((f) => !within || layerOf(moduleOf(f)) === within);
    expect(scope.filter((f) => !owners.includes(moduleOf(f)) && pattern.test(code(f)))).toEqual([]);
  });

test("below commands/, code takes the parts of the context it uses, never all of it, and never talks to the user", () => {
  // The context itself, and the real one the entry point uses
  const core = files.filter((f) => layerOf(moduleOf(f)) === "core" && !["context", "real-context"].includes(moduleOf(f)));
  // Named in what it imports from the context: Context (everything) or Console (the user)
  const takes = core.filter((f) => /import[^;]*\b(Context|Console)\b[^;]*from\s+["']\.\/context["']/.test(source(f)));
  // Or used, typed or not
  const talks = core.filter((f) => /(?<!\bconsole)\.(say|warn|ask|choose)\(/.test(code(f)));
  expect({ takes, talks }).toEqual({ takes: [], talks: [] });
});

test("the Dockerfile's image generation is the one compat.ts says orca makes", () => {
  const label = /orca\.generation="(\d+)"/.exec(readFileSync(join(CLI, "../Dockerfile"), "utf8"))?.[1];
  expect(Number(label)).toBe(CURRENT);
});

test("container-features.md names every feature and mount in the code, and the files it cites exist", () => {
  const doc = readFileSync(join(CLI, "../container-features.md"), "utf8");
  const named = [...CREATION.map((f) => f.id), WORKSPACE_FILE, ...mounts({ folder: "", home: "" }).map((m) => m.target)];
  expect(named.filter((n) => !doc.includes(`\`${n}\``))).toEqual([]);
  const cited = [...doc.matchAll(/`((?:cli|image)\/[\w./-]+)`/g)].map((m) => join(CLI, "..", m[1]));
  expect(cited.filter((p) => !existsSync(p) || !statSync(p).isFile())).toEqual([]);
});
