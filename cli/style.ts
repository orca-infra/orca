import { styleText } from "node:util";

type Format = Parameters<typeof styleText>[0];

/**
 * Styles text for a terminal that shows color (Node's util.styleText, built into Bun); plain when
 * color is off. Only where the command line lays text out: messages stay plain, as the dashboard
 * shows them too
 */
export const style =
  (color: boolean) =>
  (format: Format, text: string): string =>
    color ? styleText(format, text, { validateStream: false }) : text;

/** Whether a stream shows color (as https://clig.dev's Output section has it): a terminal, NO_COLOR unset (orca --no-color sets it), and TERM not dumb */
export const colorFor = (stream: { isTTY?: boolean }) => Boolean(stream.isTTY) && !process.env.NO_COLOR && process.env.TERM !== "dumb";
