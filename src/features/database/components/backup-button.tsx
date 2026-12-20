"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { backupButtonAction, fullBackupButtonAction } from "@/features/database/actions/backup-button.action";
import { Check, DatabaseZap, Layers, X } from "lucide-react";
import { ButtonWithConfirm } from "@/components/common/button-with-confirm";
import type { BackupEngine } from "@/features/database/utils/backup-method";

export type BackupButtonProps = {
  databaseId: string;
  disable: boolean;
  engine: BackupEngine;
  iconOnly?: boolean;
};

const REPLICA_RUNS: Partial<Record<BackupEngine, { noun: string; description: string }>> = {
  sync: {
    noun: "Sync",
    description: "Mirror the directory to its storages now? Files removed from the source are deleted from the replica.",
  },
  copy: {
    noun: "Copy",
    description: "Copy new and changed files to its storages now? Nothing is deleted from the replica.",
  },
};

export const BackupButton = (props: BackupButtonProps) => {
  const queryClient = useQueryClient();
  const router = useRouter();
  const replicaRun = REPLICA_RUNS[props.engine];

  const mutation = useMutation({
    mutationFn: async ({ databaseId, full }: { databaseId: string; full: boolean }) => {
      const backup = await (full ? fullBackupButtonAction : backupButtonAction)(databaseId);
      if (backup?.data?.success) {
        toast.success(
          replicaRun
            ? `${replicaRun.noun} has been successfully requested.`
            : backup.data.actionSuccess?.message || "Backup created successfully!",
        );
        queryClient.invalidateQueries({
          queryKey: ["database-data", props.databaseId],
        });
        queryClient.invalidateQueries({
          queryKey: ["backups", props.databaseId],
        });
        router.refresh();
      } else {
        const refusal = backup?.data && !backup.data.success ? backup.data.actionError?.message : undefined;
        toast.error(refusal || backup?.serverError || (replicaRun ? `Failed to request a ${replicaRun.noun.toLowerCase()}.` : "Failed to create backup."));
      }
    },
  });
  const HandleAction = async (full = false) => {
    await mutation.mutateAsync({ databaseId: props.databaseId, full });
  };

  const backupButton = (
    <ButtonWithConfirm
      title={replicaRun ? `Run ${replicaRun.noun}` : "Create Backup"}
      description={replicaRun ? replicaRun.description : "Are you sure you want to create a backup?"}
      button={{
        main: {
          disabled: props.disable,
          className: props.iconOnly ? undefined : "w-full md:w-auto",
          text: props.iconOnly ? undefined : replicaRun ? replicaRun.noun : "Backup",
          tooltipText: props.iconOnly ? (replicaRun ? `Run ${replicaRun.noun.toLowerCase()} now` : "Back up now") : undefined,
          variant: props.iconOnly ? "outline" : "default",
          icon: <DatabaseZap />,
        },
        confirm: {
          className: "w-full",
          text: replicaRun ? `Yes, ${replicaRun.noun.toLowerCase()} now` : "Yes, create backup",
          icon: <Check />,
          variant: "default",
          onClick: async () => {
            await HandleAction();
          },
        },
        cancel: {
          className: "w-full",
          text: "No, cancel",
          icon: <X />,
          variant: "outline",
        },
      }}
      isPending={mutation.isPending}
    />
  );

  if (props.engine !== "physical") return backupButton;

  return (
    <div className={props.iconOnly ? "flex gap-2" : "flex flex-col gap-2 md:flex-row"}>
      {backupButton}
      <ButtonWithConfirm
        title="Full backup"
        description="Start a new chain with a full backup now? The next backups are incrementals on it."
        button={{
          main: {
            disabled: props.disable,
            className: props.iconOnly ? undefined : "w-full md:w-auto",
            text: props.iconOnly ? undefined : "Full backup",
            tooltipText: props.iconOnly ? "Full backup now" : undefined,
            variant: "outline",
            icon: <Layers />,
          },
          confirm: {
            className: "w-full",
            text: "Yes, full backup",
            icon: <Check />,
            variant: "default",
            onClick: async () => {
              await HandleAction(true);
            },
          },
          cancel: {
            className: "w-full",
            text: "No, cancel",
            icon: <X />,
            variant: "outline",
          },
        }}
        isPending={mutation.isPending}
      />
    </div>
  );
};
