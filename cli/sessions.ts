import { type Runtime } from "./context";

/** A Claude session in a project's home, as the dashboard lists it. */
export type Session = { project: string; id: string; title: string; updated: number };

/** Where Claude keeps sessions for /workspace, within a project's home */
const SESSIONS = ".claude/projects/-workspace";

/** A project's sessions, newest first, read from its home through the box interface (wherever the box is) */
export async function listSessions(ctx: Runtime, project: string): Promise<Session[]> {
  const files = (await ctx.boxes.home.list(project, SESSIONS)).filter((f) => /^[0-9a-f-]{36}\.jsonl$/.test(f.name));
  const read = (name: string) => (from: "start" | "end") => ctx.boxes.home.read(project, `${SESSIONS}/${name}`, { from, bytes: CHUNK });
  const sessions = await Promise.all(files.map(async (f) => ({ project, id: f.name.slice(0, -6), title: await titleOf(read(f.name)), updated: f.modified })));
  return sessions.sort((a, b) => b.updated - a.updated);
}

/**
 * Claude's own title for the session (its latest ai-title or custom-title record, near the
 * end), else the first thing the user typed. Session files can be many MB, so only the
 * last and first 256 KB are read.
 */
async function titleOf(read: (from: "start" | "end") => Promise<string>): Promise<string> {
  const titled = lines(await read("end")).reverse().map(parse).find((r) => r?.customTitle || r?.aiTitle);
  if (titled) return String(titled.customTitle || titled.aiTitle);
  for (const r of lines(await read("start")).map(parse)) {
    if (r?.type !== "user" || r.isMeta) continue;
    const c = r.message?.content;
    const text = typeof c === "string" ? c : Array.isArray(c) ? c.find((p: { type: string }) => p.type === "text")?.text : undefined;
    if (text && !text.startsWith("<")) return text.length > 80 ? text.slice(0, 79) + "…" : text;
  }
  return "Untitled session";
}

const CHUNK = 256 * 1024;

const lines = (text: string) => text.split("\n").filter(Boolean);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function parse(line: string): any {
  try {
    return JSON.parse(line);
  } catch {
    return null; // a line cut off at the edge of a chunk
  }
}
