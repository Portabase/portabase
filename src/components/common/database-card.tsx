"use client";
import Image from "next/image";
import {ReactNode, useState, MouseEvent} from "react";
import {Card} from "@/components/ui/card";
import {ConnectionIndicator} from "@/components/common/connection-indicator";
import {StatusBadge} from "@/components/common/status-badge";
import {formatDateLastContact, formatLocalizedDate} from "@/utils/date-formatting";
import {Backup, Database} from "@/db/schema/07_database";
import {ChevronRight, Activity, Fingerprint, Copy, Check, DatabaseBackup, History} from "lucide-react";
import {cn} from "@/lib/utils";

export type DatabaseCardData = Database & {
    lastBackup?: Pick<Backup, "status" | "createdAt"> | null;
    restorableUntil?: string | null;
};

export type DatabaseCardProps = {
    data: DatabaseCardData;
    withDetails?: boolean;
    selectable?: boolean;
    selected?: boolean;
    onToggleSelect?: (databaseId: string) => void;
    deleteButton?: ReactNode;
    configureButton?: ReactNode;
};

export const DatabaseCard = (props: DatabaseCardProps) => {
    const {data: database, withDetails = true, selectable = false, selected = false, onToggleSelect, deleteButton, configureButton} = props;
    const [isCopied, setIsCopied] = useState(false);

    const handleCopy = (e: MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        navigator.clipboard.writeText(database.agentDatabaseId ?? "");
        setIsCopied(true);
        setTimeout(() => setIsCopied(false), 2000);
    };

    return (
        <Card
            className={cn(
                "relative h-full flex flex-col p-4 transition-all border-border/50 bg-card hover:bg-accent/50 hover:border-primary/50 group-hover:shadow-lg overflow-hidden gap-0",
                selected && "ring-1 ring-primary border-primary",
            )}>
            {selectable && (
                <button
                    type="button"
                    aria-pressed={selected}
                    aria-label={selected ? "Deselect database" : "Select database"}
                    onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onToggleSelect?.(database.id);
                    }}
                    className={cn(
                        "absolute top-3 left-3 z-20 w-5 h-5 rounded-md border-2 flex items-center justify-center transition-colors",
                        selected ? "bg-primary border-primary text-primary-foreground" : "border-muted-foreground/50 bg-background/70",
                    )}
                >
                    {selected && <Check className="w-3 h-3" />}
                </button>
            )}
            <div className={cn("flex items-start justify-between mb-2", selectable && "pl-7")}>
                <div
                    className="relative w-12 h-12 p-2 bg-background rounded-xl border border-border/50 shadow-sm flex items-center justify-center group-hover:border-primary/30 transition-all duration-300 group-hover:scale-105">
                    <Image
                        src={`/images/${database.dbms}.png`}
                        alt={`${database.dbms} icon`}
                        width={32}
                        height={32}
                        className="object-contain w-full h-full"
                    />
                </div>
                <div className="flex flex-col items-end gap-3">
                    <div className="scale-100 origin-right">
                        <ConnectionIndicator date={database.lastContact}/>
                    </div>
                </div>
            </div>

            <div className="flex flex-col gap-2 flex-1">
                <h3 className="text-lg font-black text-foreground group-hover:text-primary transition-colors truncate tracking-tight">
                    {database.name}
                </h3>

                <div className="flex flex-col gap-2">
                    <div
                        className="flex items-center gap-2 text-muted-foreground group-hover:text-foreground transition-colors">
                        <div className="p-1 bg-muted/50 rounded-lg">
                            <Fingerprint className="w-3.5 h-3.5"/>
                        </div>
                        <span className="font-mono text-[10px] font-bold truncate">
                            {database.agentDatabaseId}
                        </span>
                        <button
                            onClick={handleCopy}
                            className="ml-1 p-0.5 hover:bg-muted rounded-md transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 z-10"
                            title="Copy ID"
                        >
                            {isCopied ? <Check className="w-2.5 h-2.5 text-green-500"/> :
                                <Copy className="w-2.5 h-2.5"/>}
                        </button>
                    </div>
                    <div
                        className="flex items-center gap-2 text-muted-foreground group-hover:text-foreground transition-colors">
                        <div className="p-1 bg-muted/50 rounded-lg">
                            <Activity className="w-3.5 h-3.5"/>
                        </div>
                        <span className="text-[10px] font-bold uppercase tracking-tight">
                            {formatDateLastContact(database.lastContact)}
                        </span>
                    </div>
                    {database.lastBackup !== undefined && (
                        <div
                            title="Last backup"
                            className="flex items-center gap-2 text-muted-foreground group-hover:text-foreground transition-colors">
                            <div className="p-1 bg-muted/50 rounded-lg">
                                <DatabaseBackup className="w-3.5 h-3.5"/>
                            </div>
                            {database.lastBackup ? (
                                <>
                                    <StatusBadge status={database.lastBackup.status}/>
                                    <span className="text-[10px] font-bold uppercase tracking-tight">
                                        {formatLocalizedDate(database.lastBackup.createdAt)}
                                    </span>
                                </>
                            ) : (
                                <span className="text-[10px] font-bold uppercase tracking-tight">No backup yet</span>
                            )}
                        </div>
                    )}
                    {database.restorableUntil && (
                        <div
                            title="Point-in-time recovery"
                            className="text-muted-foreground group-hover:text-foreground flex items-center gap-2 transition-colors">
                            <div className="bg-muted/50 rounded-lg p-1">
                                <History className="h-3.5 w-3.5"/>
                            </div>
                            <span className="text-[10px] font-bold tracking-tight uppercase">
                                Restorable until <time dateTime={database.restorableUntil} suppressHydrationWarning>{formatLocalizedDate(database.restorableUntil)}</time>
                            </span>
                        </div>
                    )}
                </div>
            </div>

            {(deleteButton || configureButton) ? (
                <div className="mt-4 flex items-center justify-end gap-2 pt-3 border-t border-border/50"
                     onClick={(e) => {
                         if (e.currentTarget.contains(e.target as Node)) {
                             e.preventDefault();
                         }
                     }}>
                    {configureButton}
                    {deleteButton}
                </div>
            ) : withDetails ? (
                <div className="mt-4 flex items-center justify-between pt-3 border-t border-border/50">
                <span
                    className="text-[10px] font-black uppercase tracking-widest text-primary opacity-0 group-hover:opacity-100 transition-all duration-300 transform translate-x-[-10px] group-hover:translate-x-0">Open</span>
                    <div
                        className="flex items-center gap-1 text-muted-foreground group-hover:text-primary transition-colors">
                        <span
                            className="text-[10px] font-bold uppercase tracking-widest group-hover:hidden">Details</span>
                        <ChevronRight className="w-3.5 h-3.5 group-hover:translate-x-1 transition-transform"/>
                    </div>
                </div>
            ) : null}
        </Card>
    );
};
