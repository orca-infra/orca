// When its container isn't on the current image: what recreating keeps and resets.
import { Button } from "../../components/ui/button";
import { useAction } from "../../lib/api";
import { type ProjectDetail } from "../../../shared/views";

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : null);

export function ImageUpdate({ p }: { p: ProjectDetail }) {
  const recreate = useAction("recreate");
  const [used, newest] = [when(p.image.container), when(p.image.newest)];
  const running = p.state === "running";
  return (
    <div className="mt-6 rounded-md border border-warning/50 px-4 py-3 text-sm">
      <p className="font-medium text-warning">Not on the current image</p>
      <p className="mt-1 text-pretty">
        {used && newest && used !== newest ? `This container's image was built ${used}; the current one, ${newest}.` : "This container was made from another orca image."} Recreating it
        switches to the current one.
      </p>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 text-muted-foreground">
        <dt>Kept</dt>
        <dd>the project folder, ~ (logins, memory, settings, installed tools)</dd>
        <dt>Reset</dt>
        <dd>everything else in the container, such as system packages</dd>
      </dl>
      <div className="mt-3 flex items-center gap-3">
        <Button size="sm" variant="outline" disabled={running || recreate.isPending} onClick={() => recreate.mutate({ project: p.name })}>
          Recreate in Terminal
        </Button>
        {running && <span className="text-xs text-muted-foreground">Stop it first.</span>}
      </div>
    </div>
  );
}
