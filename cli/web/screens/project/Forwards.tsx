// Its forwards: addresses, adding and removing them.
import { XIcon } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Section } from "../../components/common";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { forwardRows, NotPointing, TrustNote } from "../../components/forwards";
import { useAction } from "../../lib/api";
import { type ProjectDetail } from "../../../shared/views";

export function Forwards({ p }: { p: ProjectDetail }) {
  const add = useAction("addForward");
  const remove = useAction("removeForward");
  const [port, setPort] = useState("");
  const [url, setUrl] = useState("");

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!port) return;
    add.mutate({ project: p.name, port, url: url || undefined }, { onSuccess: () => (setPort(""), setUrl("")) });
  };
  const rows = forwardRows(p.name, p.forwards);

  return (
    <Section title="Forwards" aside={<span className="text-xs text-muted-foreground">Servers must listen on 0.0.0.0</span>}>
      {rows.length > 0 && (
        <ul className="mb-3 divide-y rounded-md border text-sm">
          {rows.map((r) => (
            <li key={r.url} className="px-3 py-2">
              <div className="flex items-center justify-between gap-4">
                <a href={r.url} target="_blank" rel="noreferrer" className="truncate font-mono text-xs hover:underline">
                  {r.url}
                </a>
                <div className="flex shrink-0 items-center gap-3">
                  <span className="font-mono text-xs whitespace-nowrap text-muted-foreground tabular-nums">→ {r.port}</span>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={r.label}
                    disabled={remove.isPending}
                    onClick={() => remove.mutate({ project: p.name, arg: String(r.remove) })}
                  >
                    <XIcon />
                  </Button>
                </div>
              </div>
              {!r.pointsHere && <NotPointing url={r.url} />}
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
        <label htmlFor="forward-port" className="sr-only">
          Port to forward
        </label>
        <Input id="forward-port" inputMode="numeric" placeholder="Port, e.g. 3000" value={port} onChange={(e) => setPort(e.target.value)} className="w-36 tabular-nums" />
        <label htmlFor="forward-url" className="sr-only">
          Also serve it at this URL (optional)
        </label>
        <Input
          id="forward-url"
          type="url"
          placeholder="Also at a URL (optional)"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          className="min-w-0 flex-1 basis-64"
        />
        <Button type="submit" size="sm" variant="outline" disabled={!port || add.isPending}>
          Forward
        </Button>
      </form>
      <TrustNote urls={rows.map((r) => r.url)} />
    </Section>
  );
}
