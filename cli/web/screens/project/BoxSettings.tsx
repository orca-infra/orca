// Its box settings: memory and CPUs, changed at once.
import { useState, type FormEvent } from "react";
import { LoadError, Section } from "../../components/common";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Skeleton } from "../../components/ui/skeleton";
import { useAction, useBoxSettings } from "../../lib/api";
import { type ProjectDetail } from "../../../shared/views";

const GB = 1024 ** 3;
const gb = (bytes: number) => String(+(bytes / GB).toFixed(1));

/** Its box settings, its container's memory and CPUs, changed at once (orca settings) */
export function BoxSettings({ p }: { p: ProjectDetail }) {
  const settings = useBoxSettings(p.name);
  const set = useAction("setSettings");
  // What's typed, until saved; null shows the current value
  const [memory, setMemory] = useState<string | null>(null);
  const [cpus, setCpus] = useState<string | null>(null);
  const l = settings.data;
  const save = (v: { memory?: string; cpus?: string }) =>
    set.mutate({ project: p.name, ...v }, { onSuccess: () => (setMemory(null), setCpus(null)) });

  const body = () => {
    if (settings.isPending) return <Skeleton className="h-9 w-72" />;
    if (settings.isError) return <LoadError error={settings.error} />;
    const l = settings.data;
    const changedMemory = memory !== null && memory !== gb(l.memory);
    const changedCpus = cpus !== null && cpus !== String(l.cpus);
    const submit = (e: FormEvent) => {
      e.preventDefault();
      // The field is in GB; "8", "8g" or "8 GB" all mean 8 GB
      save({ memory: changedMemory ? `${memory!.trim().replace(/\s*g(b)?$/i, "")}g` : undefined, cpus: changedCpus ? cpus! : undefined });
    };
    const own = { memory: l.own.memory !== undefined, cpus: l.own.cpus !== undefined };
    const source = own.memory && own.cpus ? "Its own settings" : own.memory ? "Its own memory, the default CPUs" : own.cpus ? "The default memory, its own CPUs" : "The defaults";
    return (
      <>
        <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
          <label className="grid gap-1 text-xs text-muted-foreground">
            Memory, GB
            <Input inputMode="decimal" value={memory ?? gb(l.memory)} onChange={(e) => setMemory(e.target.value)} className="w-24 tabular-nums" />
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">
            CPUs
            <Input inputMode="decimal" value={cpus ?? String(l.cpus)} onChange={(e) => setCpus(e.target.value)} className="w-24 tabular-nums" />
          </label>
          <Button type="submit" size="sm" variant="outline" disabled={!(changedMemory || changedCpus) || set.isPending}>
            Save
          </Button>
          {(own.memory || own.cpus) && (
            <Button type="button" size="sm" variant="ghost" disabled={set.isPending} onClick={() => save({ memory: "default", cpus: "default" })}>
              Use the defaults
            </Button>
          )}
        </form>
        <p className="mt-2 text-sm text-pretty text-muted-foreground">
          {[l.used && `Using ${l.used} now`, source, "Changes apply at once, without a restart"].filter(Boolean).join(" · ")}
        </p>
        {l.total && l.memory > l.total.memory && (
          <p className="mt-1 text-sm text-warning">More memory than Docker has, so Docker's own limit applies. Raise it in Docker Desktop's Settings → Resources.</p>
        )}
      </>
    );
  };

  return (
    <Section title="Box settings" aside={l?.total && <span className="text-xs text-muted-foreground tabular-nums">Docker has {gb(l.total.memory)} GB and {l.total.cpus} CPUs in all</span>}>
      {body()}
    </Section>
  );
}
