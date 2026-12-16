"use client";

import {useRef, useState} from "react";
import {Download, Loader2, X} from "lucide-react";
import {toast} from "sonner";
import {Button} from "@/components/ui/button";
import {DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger} from "@/components/ui/dropdown-menu";

type ExportFormat = "csv" | "jsonl";

type FileWriter = {write: (chunk: Uint8Array) => Promise<void>; close: () => Promise<void>; abort: () => Promise<void>};
type SaveFilePicker = (options: {suggestedName: string; types: {description: string; accept: Record<string, string[]>}[]}) => Promise<{createWritable: () => Promise<FileWriter>}>;

const FORMATS: Record<ExportFormat, {label: string; mime: string}> = {
    csv: {label: "CSV (spreadsheet)", mime: "text/csv"},
    jsonl: {label: "JSONL (one event per line)", mime: "application/x-ndjson"},
};

const NEWLINE = 10;

function countLines(chunk: Uint8Array): number {
    let lines = 0;
    for (const byte of chunk) if (byte === NEWLINE) lines++;
    return lines;
}

type AuditExportButtonProps = {
    urlFor: (format: ExportFormat) => string;
    total: number;
};

export const AuditExportButton = ({urlFor, total}: AuditExportButtonProps) => {
    const [exported, setExported] = useState<number | null>(null);
    const controllerRef = useRef<AbortController | null>(null);

    const start = async (format: ExportFormat) => {
        const url = urlFor(format);
        const showSaveFilePicker = (window as unknown as {showSaveFilePicker?: SaveFilePicker}).showSaveFilePicker;
        if (!showSaveFilePicker) {
            const link = document.createElement("a");
            link.href = url;
            link.download = "";
            link.click();
            toast.info(`Export of ${total.toLocaleString()} events started: your browser is downloading the file.`);
            return;
        }
        let writer: FileWriter;
        try {
            const handle = await showSaveFilePicker({
                suggestedName: `audit-${new Date().toISOString().slice(0, 10)}.${format}`,
                types: [{description: FORMATS[format].label, accept: {[FORMATS[format].mime]: [`.${format}`]}}],
            });
            writer = await handle.createWritable();
        } catch {
            return;
        }
        const controller = new AbortController();
        controllerRef.current = controller;
        setExported(0);
        let lines = 0;
        try {
            const response = await fetch(url, {signal: controller.signal});
            if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
            const reader = response.body.getReader();
            for (;;) {
                const {done, value} = await reader.read();
                if (done) break;
                await writer.write(value);
                lines += countLines(value);
                setExported(lines);
            }
            await writer.close();
            const events = format === "csv" ? Math.max(lines - 1, 0) : lines;
            toast.success(`Export saved: ${events.toLocaleString()} events.`);
        } catch (error) {
            await writer.abort().catch(() => undefined);
            if (controller.signal.aborted) toast.info("Export cancelled.");
            else toast.error(`Export failed: ${error instanceof Error ? error.message : String(error)}`);
        } finally {
            controllerRef.current = null;
            setExported(null);
        }
    };

    if (exported !== null) {
        const percent = total > 0 ? Math.min(99, Math.floor((exported / total) * 100)) : null;
        return (
            <div className="flex items-center gap-1">
                <Button variant="outline" disabled aria-live="polite">
                    <Loader2 className="size-4 animate-spin"/>
                    {percent === null ? `Exporting ${exported.toLocaleString()} events` : `Exporting ${percent}%`}
                </Button>
                <Button variant="ghost" size="icon" onClick={() => controllerRef.current?.abort()} aria-label="Cancel export">
                    <X className="size-4"/>
                </Button>
            </div>
        );
    }

    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <Button variant="outline"><Download className="size-4"/>Export</Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
                {(Object.keys(FORMATS) as ExportFormat[]).map((format) => (
                    <DropdownMenuItem key={format} onSelect={() => void start(format)}>{FORMATS[format].label}</DropdownMenuItem>
                ))}
            </DropdownMenuContent>
        </DropdownMenu>
    );
};
