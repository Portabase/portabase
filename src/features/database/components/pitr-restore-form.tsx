"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ButtonWithLoading } from "@/components/common/button-with-loading";
import {
  createPointInTimeRestorationAction,
  previewPointInTimeRestorationAction,
} from "@/features/database/actions/pitr-restore.action";
import { PitrWindowBar } from "@/features/database/components/pitr-window-bar";
import { formatBytes } from "@/features/stats/utils/format-bytes";
import { formatLocalizedDate } from "@/utils/date-formatting";
import { ceilToSecond, channelName, nearestRestorableOnChannels, sourceRestorableUntil, sourceStretches } from "@/features/database/utils/log-window";
import type { PitrStatus } from "@/features/database/services/log-archive.service";

type Mode = "latest" | "point";
type PreviewInput = { channelId: string; targetAt: string | null };

const PREVIEW_DELAY_MS = 300;
const BACKUP_ONLY = "backup";

export const toLocalInputValue = (iso: string) => {
  const date = ceilToSecond(new Date(iso));
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 19);
};

type Props = {
  databaseId: string;
  channels: PitrStatus["channels"];
  initialTargetAt?: string;
  onDone: () => void;
  onBackupOnly?: () => void;
};

export const PitrRestoreForm = ({ databaseId, channels, initialTargetAt, onDone, onBackupOnly }: Props) => {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<Mode>(initialTargetAt ? "point" : "latest");
  const [localTarget, setLocalTarget] = useState(initialTargetAt ? toLocalInputValue(initialTargetAt) : "");
  const [chosenChannelId, setChosenChannelId] = useState("");
  const [refusal, setRefusal] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [previewInput, setPreviewInput] = useState<PreviewInput | null>(null);

  const targetTime = mode === "point" && localTarget ? new Date(localTarget).getTime() : null;
  const targetValid = targetTime !== null && !Number.isNaN(targetTime);
  const targetAt = mode === "point" && targetValid ? new Date(targetTime).toISOString() : null;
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

  useEffect(() => {
    const timer = setTimeout(() => setPreviewInput(canSubmit ? { channelId, targetAt } : null), PREVIEW_DELAY_MS);
    return () => clearTimeout(timer);
  }, [canSubmit, channelId, targetAt]);

  const { data: preview } = useQuery({
    queryKey: ["pitr-preview", databaseId, previewInput],
    queryFn: async () =>
      previewInput
        ? ((await previewPointInTimeRestorationAction({ databaseId, storageChannelId: previewInput.channelId, targetAt: previewInput.targetAt }))?.data ?? null)
        : null,
    enabled: previewInput !== null,
  });

  const submit = async () => {
    setPending(true);
    setRefusal(null);
    const response = (await createPointInTimeRestorationAction({ databaseId, storageChannelId: channelId, targetAt }))?.data;
    setPending(false);
    if (response?.success) {
      toast.success(response.actionSuccess?.message);
      queryClient.invalidateQueries({ queryKey: ["database-data", databaseId] });
      queryClient.invalidateQueries({ queryKey: ["pitr-status", databaseId] });
      queryClient.invalidateQueries({ queryKey: ["restorations", databaseId] });
      router.refresh();
      onDone();
    } else {
      setRefusal(response?.actionError?.message ?? "An error occurred.");
    }
  };

  const changeMode = (value: string) => {
    if (value === BACKUP_ONLY) onBackupOnly?.();
    else setMode(value as Mode);
  };

  return (
    <div className="flex flex-col gap-4">
      <PitrWindowBar stretches={sourceStretches(channels)} />
      <RadioGroup value={mode} onValueChange={changeMode} className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <RadioGroupItem value="latest" id="pitr-mode-latest" />
          <Label htmlFor="pitr-mode-latest">Latest moment</Label>
        </div>
        <div className="flex items-center gap-2">
          <RadioGroupItem value="point" id="pitr-mode-point" />
          <Label htmlFor="pitr-mode-point">Point in time</Label>
        </div>
        {onBackupOnly && (
          <div className="flex items-center gap-2">
            <RadioGroupItem value={BACKUP_ONLY} id="pitr-mode-backup" />
            <Label htmlFor="pitr-mode-backup">This backup only (no WAL replay)</Label>
          </div>
        )}
      </RadioGroup>
      {mode === "point" && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="pitr-target">Date and time (your local time)</Label>
          <Input id="pitr-target" type="datetime-local" step={1} value={localTarget} onChange={(event) => setLocalTarget(event.target.value)} />
          {targetAt && <span className="text-muted-foreground text-xs">UTC: {targetAt}</span>}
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
                {channelName(channel)}
                {channel.restorableUntil ? ` (until ${formatLocalizedDate(channel.restorableUntil, { seconds: true })})` : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {canSubmit && preview && "baseConsistentAt" in preview && (
          <span className="text-muted-foreground text-xs">
            Uses the base of {formatLocalizedDate(preview.baseConsistentAt, { seconds: true })}, replays {formatBytes(preview.replayBytes)} of WAL
          </span>
        )}
      </div>
      {nearest && (nearest.before || nearest.after) && (
        <p className="text-muted-foreground text-xs">
          Nearest restorable moments:{" "}
          {nearest.before && <span title={nearest.before.toISOString()}>before {formatLocalizedDate(nearest.before, { seconds: true })}</span>}
          {nearest.before && nearest.after && " / "}
          {nearest.after && <span title={nearest.after.toISOString()}>after {formatLocalizedDate(nearest.after, { seconds: true })}</span>}
        </p>
      )}
      {refusal && (
        <p role="alert" className="text-destructive text-sm">
          {refusal}
        </p>
      )}
      <ButtonWithLoading type="button" className="ml-auto" isPending={pending} disabled={pending || !canSubmit} onClick={submit}>
        Confirm
      </ButtonWithLoading>
    </div>
  );
};
