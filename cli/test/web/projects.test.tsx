import { expect, test } from "bun:test";
import { fireEvent, within } from "@testing-library/react";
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

test("what the doctor's checks find not passing, in the page's own words, with its fix", async () => {
  const doctor = {
    status: "fail",
    checks: [
      { check: "docker:engine", status: "pass", finding: { kind: "engine", version: "27.0.0", memory: 16 * 1024 ** 3, cpus: 10 } },
      { check: "container:ready", status: "fail", finding: { kind: "container-unready", project: "app", problem: { ran: true, missing: [{ target: "/workspace", source: "~/dev/app" }] } } },
    ],
  };
  const { screen } = await open("/", [{ name: "app", container: "running" }], { respond: (path) => (path === "/api/doctor" ? Response.json(doctor) : undefined) });
  const down = await screen.findByRole("status");
  expect(down.textContent).toContain("✗ app's container: isn't ready: /workspace (~/dev/app on this Mac) isn't there inside it");
  expect(down.textContent).toContain("Stop app, then open a terminal in it again.");
  expect(down.textContent).toContain("✓ Docker: version 27.0.0, with 16 GB and 10 CPUs in all");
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
