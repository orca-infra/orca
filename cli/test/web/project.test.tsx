import { expect, test } from "bun:test";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { gone, open } from "../support/web";

const section = async (screen: Awaited<ReturnType<typeof open>>["screen"], title: string) =>
  (await screen.findByRole("heading", { name: title })).closest("section") as HTMLElement;
const type = (el: HTMLElement, value: string) => fireEvent.input(el, { target: { value } });

test("a running project's terminals: what runs in each, and Attach opens that one", async () => {
  const { screen, launched } = await open("/p/app", [
    { name: "app", container: "running", terminals: [["1", "claude", "✳ Fix login", true], ["2", "bash"]] },
  ]);
  const terminals = await section(screen, "Terminals");
  const rows = within(terminals).getAllByRole("listitem");
  expect(rows.map((r) => r.textContent)).toEqual([expect.stringContaining("✳ Fix login"), expect.stringContaining("bash")]);
  expect(rows[0].textContent).toContain("in a window");

  fireEvent.click(within(rows[1]).getByRole("button", { name: "Attach" }));
  await waitFor(() => expect(launched.length).toBe(1));
  expect(launched[0].join(" ")).toContain("--terminal 2");
});

test("a project's own findings are on its page, each with its fix; its container's readiness is asked only there", async () => {
  const { screen, requests } = await open("/p/app", [{ name: "app", container: "running", oom: true, missing: ["/workspace"] }]);
  const problems = (await screen.findByRole("heading", { name: "Down" })).closest("section") as HTMLElement;
  await waitFor(() => expect(problems.textContent).toContain("✗ app's container: isn't ready: /workspace"));
  expect(problems.textContent).toContain("! app's memory: Linux killed a process in its container for lack of memory since the container started");
  expect(problems.textContent).toContain("Give it more memory in its box settings");
  expect(requests.some((r) => r.path === "/api/projects/app/health")).toBe(true);
  // Not at the top: it's this project's, not everything's
  expect(screen.getByRole("status").textContent).toBe("");
});

test("New terminal opens one more", async () => {
  const { screen, launched } = await open("/p/app", [{ name: "app", container: "running" }]);
  fireEvent.click(await screen.findByRole("button", { name: /New terminal/ }));
  await waitFor(() => expect(launched.length).toBe(1));
  expect(launched[0].join(" ")).toContain("--new");
});

test("Stop lists the terminals it ends; Cancel leaves it running, Stop stops it", async () => {
  const { screen, state } = await open("/p/app", [{ name: "app", container: "running", terminals: [["1", "claude", "Fix login"], ["2", "bash"]] }]);
  fireEvent.click(await screen.findByRole("button", { name: "Stop container" }));
  let dialog = await screen.findByRole("dialog");
  expect(dialog.textContent).toContain("Stop app?");
  expect(dialog.textContent).toContain("its 2 terminals");
  expect(dialog.textContent).toContain("Fix login");
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  await gone(() => screen.queryByRole("dialog"));
  expect(state.containers[0].running).toBe(true);

  fireEvent.click(screen.getByRole("button", { name: "Stop container" }));
  dialog = await screen.findByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "Stop" }));
  await screen.findByText("Stopped app.");
  expect(state.containers[0].running).toBe(false);
  expect(await screen.findByText(/None open/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Stop container" })).toBeNull();
});

test("with no terminals open, Stop doesn't ask", async () => {
  const { screen, state } = await open("/p/app", [{ name: "app", container: "running" }]);
  fireEvent.click(await screen.findByRole("button", { name: "Stop container" }));
  await screen.findByText("Stopped app.");
  expect(state.containers[0].running).toBe(false);
});

test("the terminals say when it stops; Keep running keeps it up until stopped", async () => {
  const { screen, state } = await open("/p/app", [{ name: "app", container: "running" }]);
  const terminals = await section(screen, "Terminals");
  expect(await within(terminals).findByText("It stops when its last terminal ends.")).toBeTruthy();
  fireEvent.click(within(terminals).getByRole("button", { name: "Keep running" }));
  await screen.findByText(/app is up/);
  expect(state.containers[0].up).toBe(true);
  expect(await within(terminals).findByText(/Kept up: it runs until you stop it/)).toBeTruthy();
  expect(within(terminals).queryByRole("button", { name: "Keep running" })).toBeNull();
});

test("a stopped project can start without a terminal, kept up", async () => {
  const { screen, state, launched } = await open("/p/app", [{ name: "app", container: "stopped" }]);
  fireEvent.click(await screen.findByRole("button", { name: "Start without a terminal" }));
  await screen.findByText(/app is up/);
  expect(state.containers[0]).toMatchObject({ running: true, up: true });
  expect(launched).toEqual([]);
});

test("box settings: change memory and CPUs at once, then go back to the defaults", async () => {
  const { screen, state } = await open("/p/app", [{ name: "app", container: "running" }]);
  const box = await section(screen, "Box settings");
  const memory = (await within(box).findByLabelText("Memory, GB")) as HTMLInputElement;
  expect(memory.value).toBe("8");
  expect(within(box).getByText(/The defaults · Changes apply at once/)).toBeTruthy();
  type(memory, "12");
  fireEvent.click(within(box).getByRole("button", { name: "Save" }));
  await screen.findByText(/app now has 12 GB of memory/);
  expect(state.containers[0].memory).toBe(12 * 1024 ** 3);
  expect(await within(box).findByText(/Its own memory, the default CPUs/)).toBeTruthy();

  fireEvent.click(within(box).getByRole("button", { name: "Use the defaults" }));
  await screen.findByText(/app now has 8 GB of memory/);
  expect(state.containers[0].memory).toBe(8 * 1024 ** 3);
});

test("box settings: memory typed with its unit, as 12 GB or 12g, is 12 GB", async () => {
  const { screen, state } = await open("/p/app", [{ name: "app", container: "running" }]);
  const box = await section(screen, "Box settings");
  type((await within(box).findByLabelText("Memory, GB")) as HTMLInputElement, "12 GB");
  fireEvent.click(within(box).getByRole("button", { name: "Save" }));
  await screen.findByText(/app now has 12 GB of memory/);
  expect(state.containers[0].memory).toBe(12 * 1024 ** 3);
});

test("a failed action is an alert, so a screen reader says it at once", async () => {
  const { screen } = await open("/p/app", [{ name: "app", container: "running" }]);
  const forwards = await section(screen, "Forwards");
  type(within(forwards).getByLabelText("Port to forward"), "nope");
  fireEvent.click(within(forwards).getByRole("button", { name: "Forward" }));
  expect((await screen.findByRole("alert")).textContent).toContain("isn't a port");
});

test("a container from before terminals says so, and Stop asks, since it ends any open shells", async () => {
  const { screen } = await open("/p/app", [{ name: "app", container: "running", old: true }]);
  expect(await screen.findByText(/from before terminals/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Stop container" }));
  expect((await screen.findByRole("dialog")).textContent).toContain("any shells open in it");
});

test("forwards: add one, see its address, remove it; a bad port says why", async () => {
  const { screen } = await open("/p/app", [{ name: "app", container: "running" }]);
  const forwards = await section(screen, "Forwards");
  const port = within(forwards).getByLabelText("Port to forward");
  type(port, "3000");
  fireEvent.click(within(forwards).getByRole("button", { name: "Forward" }));
  expect(await within(forwards).findByRole("link", { name: "http://3000.app.localhost:7320" })).toBeTruthy();
  expect((port as HTMLInputElement).value).toBe("");
  // The outcome, in the page's words, links the address
  const said = (await screen.findByText(/Port 3000 of app opens at/)).closest("p") as HTMLElement;
  expect(within(said).getByRole("link", { name: "http://3000.app.localhost:7320" }).getAttribute("target")).toBe("_blank");

  fireEvent.click(within(forwards).getByRole("button", { name: "Stop forwarding app port 3000" }));
  await gone(() => within(forwards).queryByRole("link", { name: /3000/ }));

  type(port, "99999");
  fireEvent.click(within(forwards).getByRole("button", { name: "Forward" }));
  expect(await screen.findByText(/99999/)).toBeTruthy();
});

test("forwards: a URL too, what it still needs to open, and removing just it", async () => {
  const { screen } = await open("/p/app", [{ name: "app", container: "running" }]);
  const forwards = await section(screen, "Forwards");
  type(within(forwards).getByLabelText("Port to forward"), "3000");
  type(within(forwards).getByLabelText("Also serve it at this URL (optional)"), "https://dev.myapp.com/auth/callback");
  fireEvent.click(within(forwards).getByRole("button", { name: "Forward" }));
  expect(await within(forwards).findByRole("link", { name: "https://dev.myapp.com" })).toBeTruthy();
  expect(within(forwards).getByRole("link", { name: "http://3000.app.localhost:7320" })).toBeTruthy();
  // The fake Mac doesn't send dev.myapp.com to itself, and doesn't trust orca's authority yet
  expect(within(forwards).getByText("127.0.0.1 dev.myapp.com")).toBeTruthy();
  expect(within(forwards).getByText(/certificate authority/)).toBeTruthy();

  fireEvent.click(within(forwards).getByRole("button", { name: "Stop serving app port 3000 at https://dev.myapp.com" }));
  await gone(() => within(forwards).queryByRole("link", { name: "https://dev.myapp.com" }));
  expect(within(forwards).getByRole("link", { name: "http://3000.app.localhost:7320" })).toBeTruthy();
  expect(within(forwards).queryByText(/certificate authority/)).toBeNull();
});

test("an image update: what's kept and reset, and Recreate waits until it's stopped", async () => {
  const { screen, launched } = await open("/p/app", [{ name: "app", container: "running", outdated: true }]);
  expect(await screen.findByText("Not on the current image")).toBeTruthy();
  expect(screen.getByText(/built .*; the current one/)).toBeTruthy();
  const recreate = screen.getByRole("button", { name: "Recreate in Terminal" }) as HTMLButtonElement;
  expect(recreate.disabled).toBe(true);

  fireEvent.click(screen.getByRole("button", { name: "Stop container" }));
  await waitFor(() => expect(recreate.disabled).toBe(false));
  fireEvent.click(recreate);
  await waitFor(() => expect(launched.length).toBe(1));
  expect(launched[0].join(" ")).toContain("--fresh");
});

test("delete waits until it's stopped, then for the project's name; the home stays unless chosen", async () => {
  const { screen, state, ctx } = await open("/p/app", [{ name: "app", container: "stopped" }]);
  fireEvent.click(await screen.findByRole("button", { name: "Delete…" }));
  const dialog = await screen.findByRole("dialog");
  const confirm = within(dialog).getByRole("button", { name: "Delete" }) as HTMLButtonElement;
  expect(confirm.disabled).toBe(true);
  type(within(dialog).getByLabelText(/to confirm/), "ap");
  expect(confirm.disabled).toBe(true);
  type(within(dialog).getByLabelText(/to confirm/), "app");
  expect(confirm.disabled).toBe(false);
  fireEvent.click(confirm);
  await gone(() => screen.queryByRole("dialog"));
  expect(state.containers).toHaveLength(0);
  expect(existsSync(join(ctx.orcaDir, "projects/app/home"))).toBe(true);
});

test("delete is unavailable while it runs", async () => {
  const { screen } = await open("/p/app", [{ name: "app", container: "running" }]);
  expect((await screen.findByRole("button", { name: "Delete…" }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getAllByText("Stop it first.").length).toBeGreaterThan(0);
});

test("a folder still on a container from before project homes: its page has nothing special; a new terminal says how to migrate", async () => {
  const { screen, launched } = await open("/p/legacy", [{ name: "legacy", notMigrated: true }]);
  fireEvent.click(await screen.findByRole("button", { name: /New terminal/ }));
  expect((await screen.findByRole("alert")).textContent).toContain("orca-migrate.sh");
  expect(launched).toHaveLength(0);
});

test("Claude sessions: Resume continues one in a terminal", async () => {
  const { screen, launched } = await open("/p/app", [
    { name: "app", container: "stopped", sessions: [{ id: "11111111-2222-3333-4444-555555555555", title: "Fix login", updated: Date.now() - 3600_000 }] },
  ]);
  const sessions = await section(screen, "Claude sessions");
  expect(within(sessions).getByText("Fix login")).toBeTruthy();
  fireEvent.click(within(sessions).getByRole("button", { name: "Resume" }));
  await waitFor(() => expect(launched.length).toBe(1));
  expect(launched[0].join(" ")).toContain("claude --resume 11111111-2222-3333-4444-555555555555");
});

test("an unknown project says so, naming the real ones", async () => {
  const { screen } = await open("/p/nope", [{ name: "app" }]);
  expect(await screen.findByText(/no project named "nope"/)).toBeTruthy();
  expect(screen.getByText(/Projects: app/)).toBeTruthy();
});
