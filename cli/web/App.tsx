import { useState, useSyncExternalStore } from "react";
import { CheckList, LoadError, NoticeBar, link, notPassing } from "./components/common";
import { Button } from "./components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./components/ui/dialog";
import { NoticeProvider } from "./lib/notice";
import { useDoctor, useHealth, useInfo, useProjects, useSharing } from "./lib/api";
import { cn } from "./lib/utils";
import { projectOf } from "../shared/project";
import { Forwards } from "./screens/Forwards";
import { Project } from "./screens/project";
import { Projects } from "./screens/Projects";
import { Sessions } from "./screens/Sessions";

/** The current route, from the URL hash: #/, #/p/<name>, #/sessions, #/forwards */
function useRoute(): string {
  return useSyncExternalStore(
    (onChange) => (window.addEventListener("hashchange", onChange), () => window.removeEventListener("hashchange", onChange)),
    () => location.hash.replace(/^#/, "") || "/",
  );
}

export function App() {
  const route = useRoute();
  const project = route.match(/^\/p\/(.+)$/);
  return (
    <div className="mx-auto min-h-dvh max-w-5xl px-6 pb-16">
      <Header route={route} />
      <Down />
      <NoticeProvider render={(notice, clear) => <NoticeBar notice={notice} onClose={clear} />}>
        <main>
          {project ? <Project name={decodeURIComponent(project[1])} key={project[1]} /> : route === "/sessions" ? <Sessions /> : route === "/forwards" ? <Forwards /> : <Projects />}
        </main>
      </NoticeProvider>
    </div>
  );
}

function Header({ route }: { route: string }) {
  const info = useInfo();
  const tab = (path: string, label: string, active: boolean) => (
    <a href={link(path)} aria-current={active ? "page" : undefined} className={cn("rounded-md px-2.5 py-1.5 text-sm", active ? "bg-muted font-medium" : "text-muted-foreground hover:text-foreground")}>
      {label}
    </a>
  );
  return (
    <header className="flex flex-wrap items-center justify-between gap-4 py-5">
      <div className="flex items-center gap-6">
        <span className="font-semibold">Orca</span>
        <nav className="flex gap-1">
          {tab("/", "Projects", route === "/" || route.startsWith("/p/"))}
          {tab("/sessions", "Sessions", route === "/sessions")}
          {tab("/forwards", "Forwards", route === "/forwards")}
        </nav>
      </div>
      <p className="text-xs text-muted-foreground tabular-nums">
        {info.data && (
          <>
            <ForwardsStatus /> · {info.data.version} ·{" "}
          </>
        )}
        <RunChecks />
      </p>
    </header>
  );
}

/** How many forwards there are and whether they can open, linking to them. */
function ForwardsStatus() {
  const info = useInfo();
  const projects = useProjects();
  const count = (projects.data ?? []).reduce((n, p) => n + p.forwards.length, 0);
  const proxy = info.data?.proxy;
  if (!proxy || !projects.data) return null;
  const forwards = `${count} forward${count === 1 ? "" : "s"}`;
  return (
    <a href={link("/forwards")} className="hover:text-foreground hover:underline">
      {count === 0 ? "No forwards" : proxy.running ? `${forwards} on 127.0.0.1:${proxy.port}` : <span className="text-warning">{forwards} · proxy stopped</span>}
    </a>
  );
}

/**
 * What's down under every project, on every page, each with its fix; nothing when all's well.
 * From the light checks (Docker, Docker Desktop, the proxy), often, and file sharing (are
 * running containers' folders there), once a minute; one project's findings go on that project,
 * and the rest of the checks run from Run checks.
 */
function Down() {
  const light = useHealth().data?.checks ?? [];
  // The slower run adds what the light one doesn't check: file sharing, by every running container's folders
  const sharing = (useSharing().data?.checks ?? []).filter((c) => !light.some((l) => l.check === c.check));
  const down = notPassing([...light, ...sharing]).filter((c) => projectOf(c.finding) === undefined);
  return (
    <div role="status" className={cn(down.length ? "mb-6 rounded-md border border-destructive/40 px-4 py-3 text-sm" : "hidden")}>
      {down.length > 0 && <CheckList checks={down} />}
    </div>
  );
}

/** Every check orca doctor makes, the slow ones too, when asked for, with how they stand as a whole */
function RunChecks() {
  const [open, setOpen] = useState(false);
  const doctor = useDoctor(open);
  const checks = doctor.data?.checks ?? [];
  const count = (s: string) => checks.filter((c) => c.status === s).length;
  const [down, look] = [count("fail"), count("warn")];
  return (
    <>
      <button onClick={() => setOpen(true)} className="hover:text-foreground hover:underline">
        Run checks
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Checks</DialogTitle>
            <DialogDescription>Every check orca doctor makes, lowest layer first.</DialogDescription>
          </DialogHeader>
          <div aria-live="polite" aria-busy={doctor.isFetching} className="text-sm">
            {doctor.isFetching ? (
              <p className="text-muted-foreground">Running every check; counting file sharing's open files takes a few seconds…</p>
            ) : doctor.isError ? (
              <LoadError error={doctor.error} />
            ) : doctor.data ? (
              <>
                <p className="mb-3 font-medium">
                  {down ? `${down === 1 ? "One thing is" : `${down} things are`} down${look ? `, ${look} to look at` : ""}: fix the first listed first.` : `Nothing is down${look ? `; ${look} to look at` : ""}.`}
                </p>
                <CheckList checks={checks} />
              </>
            ) : null}
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={doctor.isFetching} onClick={() => doctor.refetch()}>
              Run again
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
