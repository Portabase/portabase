"use client"

import {useState} from "react";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
    DialogTrigger
} from "@/components/ui/dialog";
import {Button} from "@/components/ui/button";
import {Tooltip, TooltipContent, TooltipTrigger} from "@/components/ui/tooltip";
import {DatabaseWith} from "@/db/schema/07_database";
import {Separator} from "@/components/ui/separator";
import {Import} from "lucide-react";
import {UploadBackupZone} from "@/features/database/components/import-upload-zone";

type ImportModalProps = {
    database: DatabaseWith;
}

export const ImportModal = ({database}: ImportModalProps) => {
    const [open, setOpen] = useState(false);
    const [hasFile, setHasFile] = useState(false);

    return (
        <Dialog open={open} onOpenChange={(nextOpen) => { setOpen(nextOpen); if (!nextOpen) setHasFile(false); }}>
            <Tooltip>
                <TooltipTrigger asChild>
                    <DialogTrigger asChild>
                        <Button variant="outline" aria-label="Import backup" onClick={() => setOpen(true)}>
                            <Import/>
                        </Button>
                    </DialogTrigger>
                </TooltipTrigger>
                <TooltipContent>Import backup</TooltipContent>
            </Tooltip>
            <DialogContent preventOutsideClose={hasFile}>
                <DialogHeader>
                    <DialogTitle>Import Backup</DialogTitle>
                    <DialogDescription>
                        Import backup file of your choice.
                    </DialogDescription>
                    <Separator className="mt-3 "/>
                    <UploadBackupZone
                        onFileChange={setHasFile}
                        onSuccessAction={() => { setOpen(false); setHasFile(false); }}
                        database={database}/>
                </DialogHeader>
            </DialogContent>
        </Dialog>
    )
}
