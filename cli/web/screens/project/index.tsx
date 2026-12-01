// A project's page: its state, then a section per thing it has (each in this folder).
import { ArrowLeftIcon, TerminalIcon } from "lucide-react";
import { LoadError, StateLabel, link } from "../../components/common";
import { Button } from "../../components/ui/button";
import { Skeleton } from "../../components/ui/skeleton";
import { actions, useAction, useProject, type ProjectDetail } from "../../lib/api";
import { migrateCommand } from "../../../shared/project";
import { ImageUpdate } from "./ImageUpdate";
import { Terminals } from "./Terminals";
import { Forwards } from "./Forwards";
import { BoxSettings } from "./BoxSettings";
import { Sessions } from "./Sessions";
import { Danger } from "./Danger";

export function Project({ name }: { name: string }) {
  const project = useProject(name);
  return (
    <>
      <a href={link("/")} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeftIcon className="size-4" /> Projects
      </a>
      <div className="mt-4">
        {project.isPending ? (
          <div className="grid gap-3" aria-busy="true" aria-label="Loading project">
            <Skeleton className="h-7 w-48" />
            <Skeleton className="h-4 w-80" />
          </div>
        ) : project.isError ? (
          <LoadError error={project.error} />
        ) : (
          <Detail p={project.data} />
        )}
      </div>
    </>
  );
}

function Detail({ p }: { p: ProjectDetail }) {
  const open = useAction(actions.open);
  const migrated = p.state !== "not migrated";
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-balance">{p.name}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            <StateLabel state={p.state} />
            <span className="font-mono text-xs text-muted-foreground">{p.folder}</span>
          </div>
        </div>
        {migrated && (
          <Button onClick={() => open.mutate({ project: p.name })} disabled={open.isPending}>
            <TerminalIcon /> New terminal
          </Button>
        )}
      </div>

      {!migrated && (
        <div className="mt-6 rounded-md border border-warning/50 px-4 py-3 text-sm">
          <p>This folder still has its container from before project homes. Migrate it to use it with Orca:</p>
          <p className="mt-2 font-mono text-xs">{migrateCommand(p.folder ?? "<folder>")}</p>
        </div>
      )}
      {p.imageUpdate && <ImageUpdate p={p} />}
      {migrated && <Terminals p={p} />}
      {migrated && <Forwards p={p} />}
      {migrated && <BoxSettings p={p} />}
      <Sessions p={p} />
      {migrated && <Danger p={p} />}
    </>
  );
}
