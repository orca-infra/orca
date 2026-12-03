import { styleText } from "node:util";

type Format = Parameters<typeof styleText>[0];

/**
 * Styles text for a terminal that shows color (Node's util.styleText, built into Bun); plain when
 * color is off. Only where the command line lays text out (ui/words.ts, the entry point's errors):
 * the words themselves stay plain, as the log and --json have them
 */
export const style =
  (color: boolean) =>
  (format: Format, text: string): string =>
    color ? styleText(format, text, { validateStream: false }) : text;

/** Whether a stream shows color (as https://clig.dev's Output section has it): a terminal, NO_COLOR unset (orca --no-color sets it), and TERM not dumb */
export const colorFor = (stream: { isTTY?: boolean }) => Boolean(stream.isTTY) && !process.env.NO_COLOR && process.env.TERM !== "dumb";

/** A table cell: its text, and how it's styled with color (a deviation from the usual, say) */
export type Cell = string | { text: string; format: Format };

/**
 * Rows as a table, as docker ps and gcloud's lists print them: a header row in capitals, columns
 * aligned on the text (color aside), two spaces apart, no trailing spaces
 */
export function table(color: boolean, header: string[], rows: Cell[][]): string[] {
  const paint = style(color);
  const text = (c: Cell | undefined) => (c === undefined ? "" : typeof c === "string" ? c : c.text);
  const all = [header, ...rows];
  const widths = header.map((_, i) => Math.max(...all.map((r) => text(r[i]).length)));
  return all.map((r) => {
    // Padded up to the last cell with text, so a line ends where its text does
    const last = header.map((_, i) => text(r[i])).findLastIndex((t) => t !== "");
    return header
      .slice(0, last + 1)
      .map((_, i) => {
        const c = r[i];
        const padded = i === last ? text(c) : text(c).padEnd(widths[i]);
        return c !== undefined && typeof c !== "string" ? paint(c.format, padded) : padded;
      })
      .join("  ");
  });
}
