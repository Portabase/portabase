"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ButtonWithLoading } from "@/components/common/button-with-loading";
import { createPointInTimeRestorationAction } from "@/features/database/actions/pitr-restore.action";
import { formatLocalizedDate } from "@/utils/date-formatting";
import { nearestRestorableOnChannels, sourceRestorableUntil } from "@/features/database/utils/log-window";
import type { PitrStatus } from "@/features/database/services/log-archive.service";

type Props = { databaseId: string; channels: PitrStatus["channels"] };

export const PitrRestoreDialog = ({ databaseId, channels }: Props) => {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"latest" | "point">("latest");
  const [localTarget, setLocalTarget] = useState("");
  const [chosenChannelId, setChosenChannelId] = useState("");
  const [refusal, setRefusal] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const targetTime = mode === "point" && localTarget ? new Date(localTarget).getTime() : null;
  const targetValid = targetTime !== null && !Number.isNaN(targetTime);
  const latestUntil = sourceRestorableUntil(channels);
  const candidateChannels = channels.filter((channel) =>
    mode === "latest"
      ? latestUntil !== null && channel.restorableUntil === latestUntil
      : targetValid &&
        channel.stretches.some((stretch) => new Date(stretch.from).getTime() <= targetTime && targetTime <= new Date(stretch.to).getTime()),
  );
  const channelId = candidateChannels.some((channel) => channel.id === chosenChannelId) ? chosenChannelId : (candidateChannels[0]?.id ?? "");
  const canSubmit = channelId !== "" && (mode === "latest" || targetValid);
  const nearest = mode === "point" && targetValid && candidateChannels.length === 0 ? nearestRestorableOnChannels(channels, new Date(targetTime)) : null;

  const submit = async () => {
    setPending(true);
    setRefusal(null);
    const response = (
      await createPointInTimeRestorationAction({
        databaseId,
        storageChannelId: channelId,
        targetAt: mode === "latest" ? null : new Date(localTarget).toISOString(),
      })
    )?.data;
    setPending(false);
    if (response?.success) {
      toast.success(response.actionSuccess?.message);
      queryClient.invalidateQueries({ queryKey: ["database-data", databaseId] });
      queryClient.invalidateQueries({ queryKey: ["pitr-status", databaseId] });
      queryClient.invalidateQueries({ queryKey: ["restorations", databaseId] });
      router.refresh();
      setOpen(false);
    } else {
      setRefusal(response?.actionError?.message ?? "An error occurred.");
    }
  };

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
          <DialogDescription>The agent rebuilds a data directory and replays the archived WAL up to the chosen moment.</DialogDescription>
        </DialogHeader>
        <RadioGroup value={mode} onValueChange={(value) => setMode(value as "latest" | "point")} className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <RadioGroupItem value="latest" id="pitr-mode-latest" />
            <Label htmlFor="pitr-mode-latest">Latest moment</Label>
          </div>
          <div className="flex items-center gap-2">
            <RadioGroupItem value="point" id="pitr-mode-point" />
            <Label htmlFor="pitr-mode-point">Point in time</Label>
          </div>
        </RadioGroup>
        {mode === "point" && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="pitr-target">Date and time (your local time)</Label>
            <Input id="pitr-target" type="datetime-local" step={1} value={localTarget} onChange={(event) => setLocalTarget(event.target.value)} />
            {targetValid && (
              <span className="text-xs text-muted-foreground">UTC: {new Date(localTarget).toISOString()}</span>
            )}
          </div>
        )}
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="pitr-channel">Storage</Label>
          <Select value={channelId} onValueChange={setChosenChannelId} disabled={candidateChannels.length === 0}>
            <SelectTrigger id="pitr-channel" className="w-full">
              <SelectValue placeholder={mode === "point" && !targetValid ? "Choose a date first" : "No storage can restore this moment"} />
            </SelectTrigger>
            <SelectContent>
              {candidateChannels.map((channel) => (
                <SelectItem key={channel.id} value={channel.id}>
                  {channel.name}
                  {channel.restorableUntil ? ` (until ${formatLocalizedDate(channel.restorableUntil)})` : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {nearest && (nearest.before || nearest.after) && (
          <p className="text-xs text-muted-foreground">
            Nearest restorable moments:{" "}
            {nearest.before && <span title={nearest.before.toISOString()}>before {formatLocalizedDate(nearest.before)}</span>}
            {nearest.before && nearest.after && " / "}
            {nearest.after && <span title={nearest.after.toISOString()}>after {formatLocalizedDate(nearest.after)}</span>}
          </p>
        )}
        {refusal && (
          <p role="alert" className="text-sm text-destructive">
            {refusal}
          </p>
        )}
        <ButtonWithLoading type="button" className="ml-auto" isPending={pending} disabled={pending || !canSubmit} onClick={submit}>
          Confirm
        </ButtonWithLoading>
      </DialogContent>
    </Dialog>
  );
};
