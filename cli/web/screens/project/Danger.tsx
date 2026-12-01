// Deleting it, after typing its name.
import { useState, type FormEvent } from "react";
import { Section, link } from "../../components/common";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { useAction } from "../../lib/api";
import { type ProjectDetail } from "../../../shared/views";

export function Danger({ p }: { p: ProjectDetail }) {
  const [open, setOpen] = useState(false);
  const [home, setHome] = useState(false);
  const [confirm, setConfirm] = useState("");
  const remove = useAction("remove");
  const running = p.state === "running";
  const nothing = p.state === "no container" && !home;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    remove.mutate(
      { project: p.name, confirm, home },
      {
        onSuccess: () => {
          setOpen(false);
          if (home) location.hash = link("/");
        }
      },
    );
  };

  return (
    <Section title="Delete">
      <div className="flex shrink-0 items-center gap-3">
        <Button size="sm" variant="outline" className="text-destructive" disabled={running} onClick={() => (setConfirm(""), setHome(false), setOpen(true))}>
          Delete…
        </Button>
        <span className="text-xs text-muted-foreground">{running ? "Stop it first." : "Your code is never deleted."}</span>
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <form onSubmit={submit} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Delete {p.name}?</DialogTitle>
              <DialogDescription>This removes the container. Your code in {p.folder} stays.</DialogDescription>
            </DialogHeader>
            <label className="flex items-start gap-2 text-sm">
              <Checkbox checked={home} onCheckedChange={(v) => setHome(v === true)} className="mt-0.5" />
              <span>
                Also delete its home: logins, Claude memory and sessions, settings, installed tools.
              </span>
            </label>
            <div className="grid gap-1.5">
              <label htmlFor="confirm-name" className="text-sm">
                Type <span className="font-mono font-medium">{p.name}</span> to confirm
              </label>
              <Input id="confirm-name" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="destructive" disabled={confirm !== p.name || nothing || remove.isPending}>
                Delete
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Section>
  );
}
