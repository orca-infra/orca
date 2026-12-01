import { createContext, useContext, useState, type ReactNode } from "react";
import { ApiFailure } from "./failure";

/** What happened after an action, or what went wrong and how to fix it, shown under the header. */
export type Notice = { kind: "info" | "error"; text: string; fix?: string } | null;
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
    done: (r: { messages: string[] }) => set({ kind: "info", text: r.messages.filter(Boolean).join(" ") }),
    failed: (e: unknown) => set({ kind: "error", text: e instanceof Error ? e.message : String(e), fix: e instanceof ApiFailure ? e.fix : undefined }),
  };
}
