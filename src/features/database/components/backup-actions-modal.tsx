"use client"
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import {Separator} from "@/components/ui/separator";
import {Alert, AlertDescription, AlertTitle} from "@/components/ui/alert";
import {EDbmsSchema} from "@/db/schema/types";
import {BackupActionsForm} from "@/features/database/components/backup-actions-form";
import {BackupPresenceDetails} from "@/features/database/components/backup-presence-details";
import {
    getBackupActionTextBasedOnActionKind,
    useBackupModal
} from "@/features/database/components/backup-modal-context";
import {PitrRestoreForm} from "@/features/database/components/pitr-restore-form";
import {PITR_RESTORE_DESCRIPTION} from "@/features/database/components/pitr-restore-dialog";
import type {PitrStatus} from "@/features/database/services/log-archive.service";
import {useEffect, useState} from "react";


type DatabaseActionsModalProps = { dbms?: EDbmsSchema; pitr?: PitrStatus | null }


export const DatabaseBackupActionsModal = ({dbms, pitr}: DatabaseActionsModalProps) => {
    const [isDirty, setIsDirty] = useState(false);
    const [backupOnly, setBackupOnly] = useState(false);
    const {open, action, backup, closeModal} = useBackupModal();
    useEffect(() => {
        if (!open) setBackupOnly(false);
    }, [open]);
    if (!backup || !action) return null;
    const text = getBackupActionTextBasedOnActionKind(action);
    const isPresence = action === "presence";
    const pitrBase = action === "restore" && !backupOnly ? pitr?.bases.find((base) => base.backupId === backup.id) : undefined;

    if (pitr && pitrBase) {
        return (
            <Dialog open={open} onOpenChange={closeModal}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Restore to a point in time</DialogTitle>
                        <DialogDescription>{PITR_RESTORE_DESCRIPTION}</DialogDescription>
                    </DialogHeader>
                    <PitrRestoreForm
                        databaseId={backup.databaseId}
                        channels={pitr.channels}
                        initialTargetAt={pitrBase.consistentAt}
                        onDone={closeModal}
                        onBackupOnly={() => setBackupOnly(true)}
                    />
                </DialogContent>
            </Dialog>
        );
    }


    return (
        <Dialog open={open} onOpenChange={closeModal}>
            <DialogContent preventOutsideClose={isDirty}>
                <DialogHeader>
                    <DialogTitle>{isPresence ? text : `${text} backup ?`}</DialogTitle>
                    <DialogDescription>
                        {isPresence ? "Backup file presence per storage" : "Select the backup storage"}
                    </DialogDescription>
                    <Separator className="mt-3 mb-3"/>
                </DialogHeader>
                {action === "restore" && dbms === "files" && (
                    <Alert>
                        <AlertTitle>Mirror restore</AlertTitle>
                        <AlertDescription>
                            The directory will be returned to this backup&apos;s state. Files created since will be
                            deleted, except excluded paths.
                        </AlertDescription>
                    </Alert>
                )}
                {isPresence
                    ? <BackupPresenceDetails backup={backup}/>
                    : <BackupActionsForm backup={backup} action={action} dbms={dbms} onDirtyChange={setIsDirty}/>}
            </DialogContent>
        </Dialog>
    )
}
