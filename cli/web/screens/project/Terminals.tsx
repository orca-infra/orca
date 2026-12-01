// Its terminals: attach to one, keep it running without one, or stop the container.
import { useState } from "react";
import { Section } from "../../components/common";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import { useAction } from "../../lib/api";
import { ago } from "../../lib/utils";
import { type ProjectDetail } from "../../../shared/views";

export function Terminals({ p }: { p: ProjectDetail }) {
  const open = useAction("open");
  const stop = useAction("stop");
  const up = useAction("up");
  const [confirming, setConfirming] = useState(false);
  const running = p.state === "running";
  const terminals = p.terminals ?? [];
  const stopNow = () => stop.mutate({ project: p.name }, { onSuccess: () => setConfirming(false) });
  // What decides when it stops, so it never stops (or keeps running) unexpectedly
  const rule = !running || p.terminals === null ? null : p.keptUp ? "Kept up: it runs until you stop it, with or without terminals." : "It stops when its last terminal ends.";

  return (
    <Section
      title="Terminals"
      aside={
        <div className="flex gap-2">
          {p.terminals !== null && !p.keptUp && (
            <Button size="sm" variant="outline" disabled={up.isPending} onClick={() => up.mutate({ project: p.name })}>
              {running ? "Keep running" : "Start without a terminal"}
            </Button>
          )}
          {running && (
            <Button size="sm" variant="outline" disabled={stop.isPending} onClick={() => (terminals.length || p.terminals === null ? setConfirming(true) : stopNow())}>
              Stop container
            </Button>
          )}
        </div>
      }
    >
      {rule && <p className="mb-3 text-sm text-pretty text-muted-foreground">{rule}</p>}
      {p.terminals === null ? (
        <p className="text-sm text-pretty text-muted-foreground">This container is from before terminals, so its shells end with their window. Recreate it to get them.</p>
      ) : terminals.length === 0 ? (
        <p className="text-sm text-muted-foreground">None open. A terminal keeps running when its window closes.</p>
      ) : (
        <ul className="divide-y rounded-md border text-sm">
          {terminals.map((t) => (
            <li key={t.name} className="flex items-center justify-between gap-4 px-3 py-2">
              <span className="flex min-w-0 items-baseline gap-3">
                <span className="font-mono text-xs tabular-nums">{t.name}</span>
                <span className="truncate">{t.title ?? t.command}</span>
              </span>
              <div className="flex shrink-0 items-center gap-3">
                <span className="text-xs text-muted-foreground tabular-nums">{t.attached ? "in a window" : ago(t.active)}</span>
                <Button size="sm" variant="ghost" onClick={() => open.mutate({ project: p.name, terminal: t.name })}>
                  Attach
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Stop {p.name}?</DialogTitle>
            <DialogDescription>
              {p.terminals === null ? "This ends any shells open in it" : `This ends ${terminals.length === 1 ? "its terminal" : `its ${terminals.length} terminals`}`} and whatever
              runs in them. Claude conversations can be continued later.
            </DialogDescription>
          </DialogHeader>
          <ul className="grid gap-1 text-sm">
            {terminals.map((t) => (
              <li key={t.name} className="truncate">
                <span className="font-mono text-xs">{t.name}</span> {t.title ?? t.command}
              </li>
            ))}
          </ul>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button variant="destructive" disabled={stop.isPending} onClick={stopNow}>
              Stop
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Section>
  );
}
