import { PlusIcon, TerminalIcon } from "lucide-react";
import { useState, type FormEvent } from "react";
import { LoadError, ProblemMark, StateLabel, UpdateFlag, link } from "../components/common";
import { Button } from "../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { Skeleton } from "../components/ui/skeleton";
import { useAction, useHealth, useInfo, useProjects } from "../lib/api";
import { PROJECT_NAME, PROJECT_NAME_RULE } from "../../shared/project";
import { type ProjectView } from "../../shared/views";

export function Projects() {
  const projects = useProjects();
  const [creating, setCreating] = useState(false);

  return (
    <>
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-xl font-semibold text-balance">Projects</h1>
        {projects.isSuccess && (
          <Button size="sm" onClick={() => setCreating(true)}>
            <PlusIcon /> New project
          </Button>
        )}
      </div>
      <NewProject open={creating} onOpenChange={setCreating} />

      <div className="mt-6">
        {projects.isPending ? (
          <Rows />
        ) : projects.isError ? (
          <LoadError error={projects.error} />
        ) : projects.data.length === 0 ? (
          <div className="rounded-md border px-6 py-10 text-center text-sm text-muted-foreground">
            <p className="text-foreground">No projects yet.</p>
            <p className="mt-2">
              Make one with <span className="text-foreground">New project</span>, or run <code className="font-mono">orca start</code> in a project folder.
            </p>
          </div>
        ) : (
          <ProjectTable projects={projects.data} />
        )}
      </div>
    </>
  );
}

function ProjectTable({ projects }: { projects: ProjectView[] }) {
  const open = useAction("open");
  // What the light checks find about each project, marked on its row; its page has the details
  const checks = useHealth().data?.checks ?? [];
  return (
    <table className="w-full text-sm">
      <thead className="text-left text-xs text-muted-foreground">
        <tr className="border-b">
          <th className="py-2 pr-4 font-medium">Project</th>
          <th className="py-2 pr-4 font-medium">State</th>
          {/* The project's page shows it; on a phone the table would be wider than the screen */}
          <th className="hidden py-2 pr-4 font-medium sm:table-cell">Folder</th>
          <th className="py-2 pr-4 font-medium">Forwards</th>
          <th className="py-2 font-medium">
            <span className="sr-only">Actions</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {projects.map((p) => (
          <tr key={p.name} className="border-b align-middle last:border-0">
            <td className="py-2.5 pr-4">
              <span className="inline-flex items-center gap-1.5">
                <a href={link(`/p/${encodeURIComponent(p.name)}`)} className="font-medium hover:underline">
                  {p.name}
                </a>
                <ProblemMark project={p.name} checks={checks} />
              </span>
            </td>
            <td className="py-2.5 pr-4">
              <div className="flex flex-wrap gap-x-3">
                <StateLabel state={p.state} />
                {p.keptUp && <span className="whitespace-nowrap text-muted-foreground">kept up</span>}
                {p.terminalCount > 0 && (
                  <span className="whitespace-nowrap text-muted-foreground tabular-nums">
                    {p.terminalCount} terminal{p.terminalCount === 1 ? "" : "s"}
                  </span>
                )}
                {p.imageUpdate && <UpdateFlag />}
              </div>
            </td>
            <td className="hidden max-w-64 truncate py-2.5 pr-4 font-mono sm:table-cell text-xs text-muted-foreground" title={p.folder ?? ""}>
              {p.folder}
            </td>
            <td className="py-2.5 pr-4">
              <div className="flex flex-wrap gap-x-3 font-mono text-xs tabular-nums">
                {p.forwards.map((f) => (
                  <a key={f.port} href={f.url} target="_blank" rel="noreferrer" className="hover:underline">
                    :{f.port}
                  </a>
                ))}
              </div>
            </td>
            <td className="py-2.5 text-right">
              <Button
                size="sm"
                variant="outline"
                disabled={open.isPending && open.variables?.project === p.name}
                onClick={() => open.mutate({ project: p.name })}
              >
                <TerminalIcon /> Open
              </Button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function NewProject({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const [name, setName] = useState("");
  const info = useInfo();
  const create = useAction("create");
  const invalid = name !== "" && !PROJECT_NAME.test(name);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name || invalid) return;
    create.mutate({ name }, {
      onSuccess: () => {
        setName("");
        onOpenChange(false);
      }
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>New project</DialogTitle>
            <DialogDescription>
              {info.data ? (
                <>
                  Its code lives in <code className="font-mono">{info.data.newProjectFolder.replace("<name>", name || "<name>")}</code>.
                </>
              ) : (
                "Its code lives in orca's folder on this Mac."
              )}{" "}
              It opens in a terminal.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5">
            <label htmlFor="new-name" className="text-sm font-medium">
              Name
            </label>
            <Input id="new-name" value={name} onChange={(e) => setName(e.target.value)} autoFocus aria-invalid={invalid} aria-describedby="new-name-help" />
            <p id="new-name-help" className={invalid ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
              {PROJECT_NAME_RULE.charAt(0).toUpperCase() + PROJECT_NAME_RULE.slice(1)}.
            </p>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!name || invalid || create.isPending}>
              Create and open
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The table's shape while it loads. */
function Rows() {
  return (
    <div className="grid gap-3" aria-busy="true" aria-label="Loading projects">
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="h-8 w-full" />
      ))}
    </div>
  );
}
