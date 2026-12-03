import { createContext, useContext, useState, type ReactNode } from "react";
import type { ActionResult, CheckView } from "../../shared/views";
import { ApiFailure } from "./failure";
import { outcome, warning, type Said } from "./words";

/**
 * What happened after an action (and anything to know even though it worked), as the page words
 * it; or what went wrong, in the error's own words, and how to fix it: shown under the header.
 */
export type Notice = ({ kind: "info" | "error"; warnings?: Said[]; recover?: string[]; findings?: CheckView[] } & Said) | null;
const NoticeContext = createContext<(n: Notice) => void>(() => {});

export function NoticeProvider({ children, render }: { children: ReactNode; render: (n: Notice, clear: () => void) => ReactNode }) {
  const [notice, setNotice] = useState<Notice>(null);
  return (
    <NoticeContext.Provider value={setNotice}>
      {render(notice, () => setNotice(null))}
      {children}
    </NoticeContext.Provider>
  );
}

/** Reports an action's outcome in the notice area. */
export function useNotify() {
  const set = useContext(NoticeContext);
  return {
    done: (r: ActionResult) => set({ kind: "info", ...outcome(r.outcome), warnings: r.warnings.map(warning) }),
    failed: (e: unknown) =>
      set({
        kind: "error",
        text: e instanceof Error ? e.message : String(e),
        fix: e instanceof ApiFailure && e.fix ? <code className="font-mono">{e.fix}</code> : undefined,
        recover: e instanceof ApiFailure ? e.recover : undefined,
        findings: e instanceof ApiFailure ? e.findings : undefined,
      }),
  };
}
