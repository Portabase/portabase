"use client";

import {useId, useState} from "react";
import {CalendarIcon, X} from "lucide-react";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Popover, PopoverContent, PopoverTrigger} from "@/components/ui/popover";
import {cn} from "@/lib/utils";
import {formatLocalDay, localDay} from "@/utils/date-formatting";

export type DateRange = {from?: string; to?: string};

type DateRangeFilterProps = {
    value: DateRange;
    onChange: (value: DateRange) => void;
};

const PRESETS: {label: string; days: number}[] = [
    {label: "Today", days: 0},
    {label: "Last 7 days", days: 6},
    {label: "Last 30 days", days: 29},
    {label: "Last 90 days", days: 89},
];

function label(value: DateRange): string | null {
    if (value.from && value.to) return value.from === value.to ? formatLocalDay(value.from) : `${formatLocalDay(value.from)} to ${formatLocalDay(value.to)}`;
    if (value.from) return `From ${formatLocalDay(value.from)}`;
    if (value.to) return `Until ${formatLocalDay(value.to)}`;
    return null;
}

export const DateRangeFilter = ({value, onChange}: DateRangeFilterProps) => {
    const [open, setOpen] = useState(false);
    const fromId = useId();
    const toId = useId();
    const text = label(value);

    const preset = (days: number) => {
        const today = new Date();
        onChange({from: localDay(new Date(today.getFullYear(), today.getMonth(), today.getDate() - days)), to: localDay(today)});
        setOpen(false);
    };

    return (
        <Popover open={open} onOpenChange={setOpen}>
            <div className="flex items-center">
                <PopoverTrigger asChild>
                    <Button variant="outline" className={cn("justify-between gap-2 font-normal", text && "rounded-r-none border-r-0", !text && "text-muted-foreground")}>
                        <CalendarIcon className="text-muted-foreground size-4 shrink-0"/>
                        <span className="truncate">{text ?? "Date range"}</span>
                    </Button>
                </PopoverTrigger>
                {text && (
                    <Button variant="outline" size="icon" className="rounded-l-none" aria-label="Clear date range" onClick={() => onChange({})}>
                        <X className="size-4"/>
                    </Button>
                )}
            </div>
            <PopoverContent className="w-72 p-3" align="start">
                <div className="grid grid-cols-2 gap-1.5">
                    {PRESETS.map((item) => (
                        <Button key={item.label} variant="ghost" size="sm" className="justify-start" onClick={() => preset(item.days)}>
                            {item.label}
                        </Button>
                    ))}
                </div>
                <div className="mt-3 grid gap-2 border-t pt-3">
                    <label htmlFor={fromId} className="text-muted-foreground grid gap-1 text-xs">From</label>
                    <Input id={fromId} type="date" value={value.from ?? ""} max={value.to || undefined} onChange={(event) => onChange({...value, from: event.target.value || undefined})}/>
                    <label htmlFor={toId} className="text-muted-foreground grid gap-1 text-xs">To</label>
                    <Input id={toId} type="date" value={value.to ?? ""} min={value.from || undefined} onChange={(event) => onChange({...value, to: event.target.value || undefined})}/>
                </div>
            </PopoverContent>
        </Popover>
    );
};
