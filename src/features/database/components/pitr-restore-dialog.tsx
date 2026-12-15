"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { PitrRestoreForm } from "@/features/database/components/pitr-restore-form";
import { sourceRestorableUntil } from "@/features/database/utils/log-window";
import type { PitrStatus } from "@/features/database/services/log-archive.service";

export const PITR_RESTORE_DESCRIPTION = "The agent rebuilds a data directory and replays the archived WAL up to the chosen moment.";

type Props = { databaseId: string; channels: PitrStatus["channels"] };

export const PitrRestoreDialog = ({ databaseId, channels }: Props) => {
  const [open, setOpen] = useState(false);
  const latestUntil = sourceRestorableUntil(channels);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <span title={latestUntil === null ? "Nothing is restorable yet" : undefined}>
        <DialogTrigger asChild>
          <Button variant="outline" size="sm" disabled={latestUntil === null}>
            Restore to a point in time
          </Button>
        </DialogTrigger>
      </span>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Restore to a point in time</DialogTitle>
          <DialogDescription>{PITR_RESTORE_DESCRIPTION}</DialogDescription>
        </DialogHeader>
        <PitrRestoreForm databaseId={databaseId} channels={channels} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
};
