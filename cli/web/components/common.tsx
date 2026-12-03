import { ArrowUpIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { Notice } from "../lib/notice";
import type { CheckView } from "../../shared/views";
import { finding } from "../lib/words";
import { STATE_SYMBOL, type State } from "../../shared/project";
import { ApiFailure } from "../lib/failure";
import { cn } from "../lib/utils";

const TONE: Record<State, string> = {
  running: "text-success",
  stopped: "text-foreground",
  "no container": "text-muted-foreground",
};

/** A project's state: always a symbol and a word, so it reads without color. */
export function StateLabel({ state, className }: { state: State; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap", TONE[state], className)}>
      <span aria-hidden>{STATE_SYMBOL[state]}</span>
      {state}
    </span>
  );
}

export function UpdateFlag() {
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap text-warning">
      <ArrowUpIcon className="size-3.5" aria-hidden />
      image update
    </span>
  );
}

export function NoticeBar({ notice, onClose }: { notice: Notice; onClose: () => void }) {
  return (
    <div aria-live="polite" className="min-h-0">
      {notice && (
        // An error interrupts a screen reader; other news waits its turn (the area is polite)
        <div
          role={notice.kind === "error" ? "alert" : undefined}
          className={cn("mb-6 flex items-start justify-between gap-4 rounded-md border px-4 py-3 text-sm", notice.kind === "error" ? "border-destructive/40 text-destructive" : "bg-muted/50")}
        >
          <div className="text-pretty">
            <p>{notice.text}</p>
            {notice.fix && <p className="mt-1 text-xs text-muted-foreground">{notice.fix}</p>}
            <Findings found={notice.findings} />
            <Recover lines={notice.recover} />
            {notice.warnings?.map((w, i) => (
              <div key={i} className="mt-2 text-warning">
                <p>{w.text}</p>
                {w.fix && <p className="mt-1 text-xs text-muted-foreground">{w.fix}</p>}
              </div>
            ))}
          </div>
          <button onClick={onClose} className="text-muted-foreground hover:text-foreground" aria-label="Dismiss">
            ✕
          </button>
        </div>
      )}
    </div>
  );
}

/** A failed load: signed out, or the error with its fix. */
export function LoadError({ error }: { error: unknown }) {
  if (error instanceof ApiFailure && error.status === 401)
    return (
      <div className="rounded-md border px-6 py-10 text-center">
        <p className="font-medium">This dashboard needs a fresh link.</p>
        <p className="mt-2 text-sm text-muted-foreground">
          Open it from a terminal on your Mac with <code className="font-mono">orca serve</code>.
        </p>
      </div>
    );
  return (
    <div role="alert" className="rounded-md border border-destructive/40 px-4 py-3 text-sm text-destructive">
      <p>{error instanceof Error ? error.message : String(error)}</p>
      {error instanceof ApiFailure && error.fix && <p className="mt-1 font-mono text-xs text-muted-foreground">{error.fix}</p>}
      <Findings found={error instanceof ApiFailure ? error.findings : undefined} />
      <Recover lines={error instanceof ApiFailure ? error.recover : undefined} />
    </div>
  );
}

/** What the doctor's checks found not passing under a failure of orca's machinery, each with its fix */
export function Findings({ found }: { found?: CheckView[] }) {
  if (!found?.length) return null;
  return (
    <div className="mt-3">
      {found.map((c, i) => {
        const f = finding(c);
        return (
          <div key={i} className={cn("text-warning", i > 0 && "mt-2")}>
            <p>
              {f.about}: {f.text}.
            </p>
            {f.fix && <p className="mt-1 text-xs text-muted-foreground">{f.fix}</p>}
          </div>
        );
      })}
    </div>
  );
}

/** What to try next, in order, after orca's machinery failed: as the server words it */
function Recover({ lines }: { lines?: string[] }) {
  if (!lines?.length) return null;
  return <pre className="mt-3 whitespace-pre-wrap font-mono text-xs text-muted-foreground">{lines.join("\n")}</pre>;
}

export function Section({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="mt-10">
      <div className="mb-3 flex items-baseline justify-between gap-4">
        <h2 className="text-sm font-semibold text-balance">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

export const link = (path: string) => `#${path}`;
