"use client";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  useZodForm,
} from "@/components/ui/form";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ButtonWithLoading } from "@/components/common/button-with-loading";
import { getChannelIcon } from "@/features/channel/components/channels-helpers";
import {
  getStatusColor,
  getStatusIcon,
} from "@/features/notifications/components/notification-log-columns";
import {
  createRestorationBackupAction,
  deleteBackupAction,
  deleteBackupStorageAction,
  downloadBackupAction,
} from "@/features/database/actions/backup-actions.action";
import {
  BackupActionsSchema,
  BackupActionsType,
} from "@/features/database/schemas/backup-actions.schema";
import {
  DatabaseActionKind,
  useBackupModal,
} from "@/features/database/components/backup-modal-context";
import { BackupWith } from "@/db/schema/07_database";
import { BackupStorageWith } from "@/db/schema/14_storage-backup";
import { isStorageAvailable } from "@/features/database/utils/backup-presence.logic";
import { formatLocalizedDate, timeAgo } from "@/utils/date-formatting";
import { describeRun, isDownloadable, isReplica } from "@/features/database/utils/backup-method";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertCircleIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {useReportFormDirty} from "@/hooks/use-report-form-dirty";

type BackupActionsFormProps = {
  backup: BackupWith;
  action: DatabaseActionKind;
  dbms?: string;
  onDirtyChange?: (dirty: boolean) => void;
};

export const BackupActionsForm = ({
  backup,
  action,
  dbms,
  onDirtyChange,
}: BackupActionsFormProps) => {
  const filteredBackupStorages =
    backup.storages?.filter((storage) => storage.deletedAt === null) ?? [];
  const { closeModal } = useBackupModal();
  const queryClient = useQueryClient();
  const router = useRouter();

  const form = useZodForm({
    schema: BackupActionsSchema,
    defaultValues: {backupStorageId: ""},
  });
  useReportFormDirty(form, onDirtyChange);
  const selectedStorageId = form.watch("backupStorageId");

  const mutation = useMutation({
    mutationFn: async (values: BackupActionsType) => {
      const runAction = () => {
        switch (action) {
          case "download":
            return downloadBackupAction({ backupStorageId: values.backupStorageId });
          case "restore":
            return createRestorationBackupAction({
              databaseId: backup.databaseId,
              backupStorageId: values.backupStorageId,
              backupId: backup.id,
            });
          case "delete":
            return deleteBackupStorageAction({
              databaseId: backup.databaseId,
              backupStorageId: values.backupStorageId,
              backupId: backup.id,
            });
          default:
            return undefined;
        }
      };

      const response = (await runAction())?.data;

      if (response?.success) {
        toast.success(response.actionSuccess?.message);
        queryClient.invalidateQueries({
          queryKey: ["database-data", backup.databaseId],
        });
        queryClient.invalidateQueries({
          queryKey: ["backups", backup.databaseId],
        });
        queryClient.invalidateQueries({
          queryKey: ["restorations", backup.databaseId],
        });
        router.refresh();
        if (action === "download") {
          const url = response.value;
          if (typeof url === "string") {
            window.open(url, "_self");
          }
          closeModal();
        } else if (action === "restore") {
          closeModal();
        } else if (action === "delete") {
          closeModal();
        } else {
          closeModal();
        }
      } else {
        toast.error(response?.actionError?.message ?? "An error occurred.");
      }
    },
  });

  const mutationDeleteEntireBackup = useMutation({
    mutationFn: async () => {
      const result = await deleteBackupAction({
        databaseId: backup.databaseId,
        backupId: backup.id,
      });

      const response = result?.data;

      if (response?.success) {
        toast.success(response.actionSuccess?.message);
        queryClient.invalidateQueries({
          queryKey: ["database-data", backup.databaseId],
        });
        queryClient.invalidateQueries({
          queryKey: ["backups", backup.databaseId],
        });
        router.refresh();
        closeModal();
      } else {
        toast.error(response?.actionError?.message);
      }
    },
  });

  return (
    <TooltipProvider>
      <Form
        form={form}
        className="flex flex-col gap-4 mb-1 min-w-0"
        onSubmit={async (values) => {
          await mutation.mutateAsync(values);
        }}
      >
        {filteredBackupStorages.length > 0 ? (
          <FormField
            control={form.control}
            name="backupStorageId"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Choose a storage backup</FormLabel>
                <FormControl>
                  <div
                    className="flex flex-col gap-2.5 overflow-y-auto overflow-x-hidden w-full pr-1"
                    style={{ maxHeight: "250px" }}
                  >
                    {filteredBackupStorages.map(
                      (storage: BackupStorageWith) => {
                      const selectable =
                        action === "delete" ||
                        (isStorageAvailable(storage) &&
                          !(action === "download" && !isDownloadable(storage.engine)) &&
                          !(action === "restore" && isReplica(storage.engine)));
                      const isMissing = storage.presence === "missing";
                      const checked = storage.lastCheckedAt
                        ? `${formatLocalizedDate(storage.lastCheckedAt)} (${timeAgo(storage.lastCheckedAt)})`
                        : "never";
                      return (
                        <button
                          key={storage.id}
                          disabled={!selectable}
                          type="button"
                          onClick={() => field.onChange(storage.id)}
                          className={`w-full flex flex-col gap-1.5 p-4 rounded-lg border text-left transition-colors
                            ${
                              field.value === storage.id
                                ? "border-foreground bg-background"
                                : "border-border bg-background" +
                                  (selectable ? " hover:border-muted-foreground" : "")
                            }
                            ${!selectable ? "opacity-50 cursor-not-allowed" : ""}`}
                        >
                         <div className="flex items-center gap-3 w-full">
                          <div
                            className={`h-4 w-4 shrink-0 rounded-full border ${
                              field.value === storage.id
                                ? "border-foreground"
                                : "border-muted-foreground"
                            } flex items-center justify-center`}
                          >
                            {field.value === storage.id && (
                              <div className="h-2 w-2 rounded-full bg-foreground" />
                            )}
                          </div>

                          <div className="flex-1 min-w-0 flex items-center gap-2">
                            <div className="shrink-0">
                              {getChannelIcon(
                                storage.storageChannel?.provider || "",
                              )}
                            </div>

                            <h3 className="font-medium text-foreground truncate flex-1">
                              {storage.storageChannel?.name}
                            </h3>

                            {storage.storageChannel?.provider && (
                              <Badge
                                variant="secondary"
                                className="text-xs font-mono shrink-0"
                              >
                                {storage.storageChannel.provider}
                              </Badge>
                            )}

                            {storage.engine === "restic" && storage.path && (
                              <Badge variant="outline" className="text-xs font-mono shrink-0" title={storage.path}>
                                snapshot {storage.path.slice(0, 8)}
                              </Badge>
                            )}
                            {isReplica(storage.engine) && (
                              <Badge variant="outline" className="text-xs font-mono shrink-0" title={storage.path ?? undefined}>
                                {storage.engine} replica
                              </Badge>
                            )}

                            <Badge
                              variant="outline"
                              className={`gap-1.5 shrink-0 ${getStatusColor(storage.status)}`}
                            >
                              {getStatusIcon(storage.status === "success")}
                              <span className="capitalize hidden sm:inline">
                                {storage.status.toUpperCase()}
                              </span>
                            </Badge>

                            {isMissing && (
                              <Badge
                                variant="outline"
                                className="shrink-0 bg-yellow-400/20 border-yellow-600/50 text-yellow-700"
                              >
                                File missing
                              </Badge>
                            )}
                          </div>
                         </div>

                         <span className="text-xs text-muted-foreground pl-7">
                           Last check: {checked}
                         </span>

                         {describeRun(storage) && (
                           <span className="text-xs text-muted-foreground pl-7">
                             {describeRun(storage)}
                           </span>
                         )}
                        </button>
                      );
                    }) ?? <p>No storages available</p>}
                  </div>
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        ) : (
          <Alert>
            <AlertCircleIcon />
            <AlertTitle>Backup does not have files</AlertTitle>
            <AlertDescription>
              <p>
                You can safely delete the entire backup; no files seem to be
                related. Maybe an error occurred.
              </p>
            </AlertDescription>
          </Alert>
        )}

        {action === "delete" && (backup.dependentBackups ?? 0) > 0 && (
          <Alert>
            <AlertCircleIcon />
            <AlertDescription>
              This also deletes {backup.dependentBackups} incremental backup(s) built on it.
            </AlertDescription>
          </Alert>
        )}

        {action === "restore" && backup.storages?.some((storage) => storage.engine === "physical") && (
          <Alert>
            <AlertCircleIcon />
            <AlertDescription>
              {dbms === "db2"
                ? "The agent restores the full backup and every incremental up to this one, in place, then rolls forward. The database is unavailable meanwhile."
                : "The agent rebuilds a ready-to-start data directory in its RESTORE_PATH folder. The running server is not touched. The start commands are in this restore's logs."}
            </AlertDescription>
          </Alert>
        )}

        <div className="flex flex-row items-center gap-x-4 w-full">
          {action === "delete" && (
            <ButtonWithLoading
              type="button"
              variant="destructive"
              onClick={() => mutationDeleteEntireBackup.mutateAsync()}
              isPending={mutationDeleteEntireBackup.isPending}
              disabled={mutationDeleteEntireBackup.isPending}
            >
              Delete entire backup
            </ButtonWithLoading>
          )}

          {filteredBackupStorages.length > 0 && (
            <ButtonWithLoading
              type="submit"
              isPending={mutation.isPending}
              disabled={mutation.isPending || !selectedStorageId}
              className="ml-auto"
            >
              Confirm
            </ButtonWithLoading>
          )}
        </div>
      </Form>
    </TooltipProvider>
  );
};
