// A project's page: its state, then a section per thing it has (each in this folder).
import { ArrowLeftIcon, TerminalIcon } from "lucide-react";
import { LoadError, StateLabel, link } from "../../components/common";
import { Button } from "../../components/ui/button";
import { Skeleton } from "../../components/ui/skeleton";
import { useAction, useProject } from "../../lib/api";
import { ImageUpdate } from "./ImageUpdate";
import { Problems } from "./Problems";
import { Terminals } from "./Terminals";
import { Forwards } from "./Forwards";
import { BoxSettings } from "./BoxSettings";
import { Sessions } from "./Sessions";
import { Danger } from "./Danger";
import { type ProjectDetail } from "../../../shared/views";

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
  const open = useAction("open");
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
        <Button onClick={() => open.mutate({ project: p.name })} disabled={open.isPending}>
          <TerminalIcon /> New terminal
        </Button>
      </div>

      <Problems project={p.name} />
      {p.imageUpdate && <ImageUpdate p={p} />}
      <Terminals p={p} />
      <Forwards p={p} />
      <BoxSettings p={p} />
      <Sessions p={p} />
      <Danger p={p} />
    </>
  );
}
