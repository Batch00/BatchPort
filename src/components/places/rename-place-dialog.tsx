"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { RotateCcwIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { renamePlaceAction } from "@/lib/actions/places";
import { useConnectionGuard } from "@/lib/offline/use-offline";

// Rename a place, from the pencil beside its title on /places/[id].
//
// THE NAME IS WHERE, NOT WHAT, the rule the entry sheet's name field states:
// event names kept landing in place names, where they are public on a shared
// profile and wrong for every later visit. The hint says it again here,
// because a rename is the other way an event name gets in.
//
// A name the user already has in the same locality is refused, not merged.
// The refusal names that place and links to it, since adding a visit there is
// what it asks for.

type Problem =
  | { kind: "conflict"; placeId: string; name: string }
  | { kind: "error"; message: string };

interface RenamePlaceDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  placeId: string;
  currentName: string;
  /** The catalog item's own name, for a catalog-linked place. Null otherwise,
   * which leaves out "Reset to venue name". */
  venueName: string | null;
  onRenamed: () => void;
}

export function RenamePlaceDialog({
  open,
  onOpenChange,
  placeId,
  currentName,
  venueName,
  onRenamed,
}: RenamePlaceDialogProps) {
  const guard = useConnectionGuard();
  const [name, setName] = useState(currentName);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [saving, setSaving] = useState(false);

  const trimmed = name.trim();
  const unchanged = trimmed === currentName;

  // A refusal is about the name it refused, so it goes the moment that changes.
  function edit(next: string) {
    setName(next);
    setProblem(null);
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !trimmed || unchanged) return;
    if (guard("Renaming a place")) return;
    setSaving(true);
    try {
      const result = await renamePlaceAction(placeId, trimmed);
      if ("conflict" in result) {
        setProblem({ kind: "conflict", ...result.conflict });
        return;
      }
      if ("error" in result) {
        setProblem({ kind: "error", message: result.error });
        return;
      }
      toast.success(`Renamed to ${result.name}.`);
      onOpenChange(false);
      onRenamed();
    } catch {
      setProblem({ kind: "error", message: "Could not rename this place." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        // Not mid-save: a result arriving for a dialog that has gone is a
        // refusal nobody sees.
        if (!saving) onOpenChange(next);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Rename place</DialogTitle>
          <DialogDescription className="sr-only">
            Change what this place is called. Its visits stay as they are.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="rename-place-name">Name</Label>
            <Input
              id="rename-place-name"
              value={name}
              onChange={(e) => edit(e.target.value)}
              disabled={saving}
              autoFocus
              autoComplete="off"
              aria-invalid={problem !== null}
              aria-describedby={
                problem ? "rename-place-hint rename-place-problem" : "rename-place-hint"
              }
            />
            <p id="rename-place-hint" className="text-xs text-muted-foreground">
              The city or venue. The event goes on the visit.
            </p>
            {problem ? (
              <p id="rename-place-problem" role="alert" className="text-xs text-destructive">
                {problem.kind === "conflict" ? (
                  <>
                    You already have{" "}
                    <Link
                      href={`/places/${problem.placeId}`}
                      className="font-medium underline underline-offset-2"
                    >
                      {problem.name}
                    </Link>{" "}
                    here. Add a visit to it instead.
                  </>
                ) : (
                  problem.message
                )}
              </p>
            ) : null}
          </div>

          {venueName !== null ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-fit"
              disabled={saving || trimmed === venueName}
              onClick={() => edit(venueName)}
            >
              <RotateCcwIcon />
              Reset to venue name
            </Button>
          ) : null}

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              disabled={saving}
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={saving || !trimmed || unchanged}>
              {saving ? "Saving" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
