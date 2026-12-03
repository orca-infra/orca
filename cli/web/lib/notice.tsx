import { createContext, useContext, useState, type ReactNode } from "react";
import type { ActionResult } from "../../shared/views";
import { ApiFailure } from "./failure";

/** What happened after an action (and anything to know even though it worked), or what went wrong and how to fix it, shown under the header. */
export type Notice = { kind: "info" | "error"; text: string; fix?: string; warnings?: { text: string; fix?: string }[]; recover?: string[]; findings?: { text: string; fix?: string }[] } | null;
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
    done: (r: ActionResult) => set({ kind: "info", text: r.outcome.text, fix: r.outcome.fix, warnings: r.warnings }),
    failed: (e: unknown) => set({ kind: "error", text: e instanceof Error ? e.message : String(e), fix: e instanceof ApiFailure ? e.fix : undefined, recover: e instanceof ApiFailure ? e.recover : undefined, findings: e instanceof ApiFailure ? e.findings : undefined }),
  };
}
