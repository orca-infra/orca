// What the checks find wrong with this project (its container not ready, a process killed for
// lack of memory), each with its fix; nothing when all's well. Its container's readiness is
// asked only while this page is open. What's down under every project is at the top of the page.
import { CheckList, notPassing, worst } from "../../components/common";
import { useProjectHealth } from "../../lib/api";
import { cn } from "../../lib/utils";
import { projectOf } from "../../../shared/project";

export function Problems({ project }: { project: string }) {
  const health = useProjectHealth(project);
  const mine = notPassing(health.data?.checks ?? []).filter((c) => projectOf(c.finding) === project);
  if (!mine.length) return null;
  return (
    <section aria-labelledby="problems" className={cn("mt-6 rounded-md border px-4 py-3 text-sm", worst(mine) === "fail" ? "border-destructive/40" : "border-warning/50")}>
      <h2 id="problems" className="mb-2 font-medium">
        {worst(mine) === "fail" ? "Down" : "To look at"}
      </h2>
      <CheckList checks={mine} />
    </section>
  );
}
