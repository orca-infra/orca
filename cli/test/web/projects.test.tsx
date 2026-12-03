import { expect, test } from "bun:test";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { gone, open } from "../support/web";

const row = async (screen: Awaited<ReturnType<typeof open>>["screen"], name: string) =>
  (await screen.findByRole("link", { name })).closest("tr") as HTMLElement;

test("each project's state, open terminals, image update and forwards", async () => {
  const { screen } = await open("/", [
    { name: "app", container: "running", terminals: [["1", "claude"], ["2", "bash"]], forwards: [3000] },
    { name: "old", container: "stopped", outdated: true },
    { name: "fresh", container: "none" },
  ]);
  const app = await row(screen, "app");
  expect(app.textContent).toContain("running");
  expect(app.textContent).toContain("2 terminals");
  expect(within(app).getByRole("link", { name: ":3000" }).getAttribute("href")).toBe("http://3000.app.localhost:7320");
  expect((await row(screen, "old")).textContent).toContain("image update");
  expect((await row(screen, "fresh")).textContent).toContain("no container");
});

test("a folder still on a container from before project homes is just one without its container; opening it says how to migrate", async () => {
  const { screen, launched } = await open("/", [{ name: "legacy", notMigrated: true }]);
  const r = await row(screen, "legacy");
  expect(within(r).getByText("no container")).toBeTruthy();
  fireEvent.click(within(r).getByRole("button", { name: /Open/ }));
  expect((await screen.findByRole("alert")).textContent).toContain("orca-migrate.sh");
  expect(launched).toHaveLength(0);
});

test("Open starts a terminal on the Mac and says so", async () => {
  const { screen, launched } = await open("/", [{ name: "app", container: "running" }]);
  fireEvent.click(within(await row(screen, "app")).getByRole("button", { name: /Open/ }));
  await screen.findByText(/in a terminal|Opening/);
  expect(launched[0].join(" ")).toContain("start");
  expect(launched[0].join(" ")).toContain("--new");
});

test("one project's finding is a marker on its row, not a banner: the light checks find a process killed for lack of memory", async () => {
  const { screen } = await open("/", [{ name: "app", container: "running", oom: true }, { name: "web", container: "running" }]);
  const mark = await within(await row(screen, "app")).findByRole("img", { name: "To look at: app's memory" });
  expect(mark.getAttribute("title")).toBe("To look at: app's memory");
  expect(within(await row(screen, "web")).queryByRole("img")).toBeNull();
  expect(screen.getByRole("status").textContent).toBe("");
});

test("Docker down is at the top of every page, with its fix", async () => {
  const { screen } = await open("/", [{ name: "app", container: "running" }], { state: { failing: ["info"] } });
  await waitFor(() => expect(screen.getByRole("status").textContent).toContain("✗ Docker: it isn't answering"));
  expect(screen.getByRole("status").textContent).toContain("docker desktop restart");
});

test("file sharing down, every running container missing its folders, is at the top of the page; one container's alone isn't", async () => {
  const { screen } = await open("/", [{ name: "app", container: "running", missing: ["/workspace"] }, { name: "web", container: "running", missing: ["/workspace"] }]);
  await waitFor(() => expect(screen.getByRole("status").textContent).toContain("✗ Folders from this Mac: no running container has its folders (app, web)"));
  expect(screen.getByRole("status").textContent).toContain("Free file sharing's open files");
});

test("one container missing its folders is that project's, not file sharing's: no banner", async () => {
  const { screen, requests } = await open("/", [{ name: "app", container: "running", missing: ["/workspace"] }, { name: "web", container: "running" }]);
  await waitFor(() => expect(requests.some((r) => r.path === "/api/health/sharing")).toBe(true));
  await screen.findByRole("link", { name: "web" });
  expect(screen.getByRole("status").textContent).toBe("");
});

test("Run checks runs every check orca doctor makes and shows each", async () => {
  const { screen, requests } = await open("/", [{ name: "app", container: "running", missing: ["/workspace"] }]);
  expect(requests.some((r) => r.path === "/api/doctor")).toBe(false);
  fireEvent.click(await screen.findByRole("button", { name: "Run checks" }));
  const dialog = await screen.findByRole("dialog");
  await waitFor(() => expect(dialog.textContent).toContain("One thing is down"));
  for (const line of ["✓ Docker: version", "✓ Folders from this Mac: missing in 1 of 1 running containers", "✗ app's container: isn't ready: /workspace", "✓ Memory:", "✓ Forwards proxy: not needed"])
    expect(dialog.textContent).toContain(line);
  expect(dialog.textContent).toContain("Stop app, then open a terminal in it again.");
});

test("no projects: says how to make one", async () => {
  const { screen } = await open("/", []);
  expect(await screen.findByText("No projects yet.")).toBeTruthy();
});

test("New project checks the name, then creates it and opens it", async () => {
  const { screen, launched, requests } = await open("/", [{ name: "app" }]);
  fireEvent.click(await screen.findByRole("button", { name: /New project/ }));
  const name = await screen.findByLabelText("Name");
  const create = screen.getByRole("button", { name: "Create and open" }) as HTMLButtonElement;
  expect(create.disabled).toBe(true);

  fireEvent.input(name, { target: { value: "bad name" } });
  expect(name.getAttribute("aria-invalid")).toBe("true");
  expect(create.disabled).toBe(true);

  fireEvent.input(name, { target: { value: "shop" } });
  expect(screen.getByText(/projects\/shop\/workspace/)).toBeTruthy();
  fireEvent.click(create);
  await gone(() => screen.queryByRole("dialog"));
  expect(requests.some((r) => r.method === "POST" && r.path === "/api/projects" && (r.body as { name: string }).name === "shop")).toBe(true);
  expect(launched[0].join(" ")).toContain("projects/shop/workspace");
});

test("a signed-out page says to open it again from orca serve", async () => {
  const { screen } = await open("/", [{ name: "app" }], { respond: () => Response.json({ error: "Unauthorized" }, { status: 401 }) });
  expect(await screen.findByText("This dashboard needs a fresh link.")).toBeTruthy();
});
