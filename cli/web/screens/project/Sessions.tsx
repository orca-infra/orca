// Its Claude sessions, to resume.
import { Section } from "../../components/common";
import { Button } from "../../components/ui/button";
import { useAction } from "../../lib/api";
import { ago } from "../../lib/utils";
import { type ProjectDetail } from "../../../shared/views";

export function Sessions({ p }: { p: ProjectDetail }) {
  const open = useAction("open");
  return (
    <Section title="Claude sessions">
      {p.sessions.length === 0 ? (
        <p className="text-sm text-muted-foreground">No sessions yet.</p>
      ) : (
        <ul className="divide-y rounded-md border text-sm">
          {p.sessions.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-4 px-3 py-2">
              <span className="truncate">{s.title}</span>
              <div className="flex shrink-0 items-center gap-3">
                <span className="text-xs text-muted-foreground tabular-nums">{ago(s.updated)}</span>
                {p.state !== "not migrated" && (
                  <Button size="sm" variant="ghost" onClick={() => open.mutate({ project: p.name, session: s.id })}>
                    Resume
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
