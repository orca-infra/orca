// A home that's a folder on this Mac (every local runtime's), read where it is.
import { closeSync, existsSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Boxes } from "../boxes";
import type { Places } from "../context";
import { homeDir } from "../state";

export const homeFiles = (ctx: Places): Boxes["home"] => ({
  async list(project, folder) {
    const dir = join(homeDir(ctx, project), folder);
    if (!existsSync(dir)) return [];
    return readdirSync(dir).flatMap((name) => {
      const s = statSync(join(dir, name), { throwIfNoEntry: false });
      return s?.isFile() ? [{ name, modified: s.mtimeMs, size: s.size }] : [];
    });
  },
  async read(project, file, part) {
    const path = join(homeDir(ctx, project), file);
    const size = statSync(path).size;
    const length = Math.min(size, part.bytes);
    const buf = Buffer.alloc(length);
    const fd = openSync(path, "r");
    try {
      readSync(fd, buf, 0, length, part.from === "start" ? 0 : size - length);
    } finally {
      closeSync(fd);
    }
    return buf.toString("utf8");
  },
});
