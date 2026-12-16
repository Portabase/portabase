"use client";

import {useEffect, useState} from "react";
import Link from "next/link";
import {toast} from "sonner";
import {AlertTriangle, CloudUpload, Info, Lock, ShieldCheck} from "lucide-react";
import {Alert, AlertDescription} from "@/components/ui/alert";
import {ButtonWithLoading} from "@/components/common/button-with-loading";
import {Popover, PopoverContent, PopoverTrigger} from "@/components/ui/popover";
import {verifyAllSealsAction} from "@/features/audit/actions/audit-seal.action";
import {timeUntil} from "@/features/audit/components/audit-format";

export type SealSchedule = {
    expression: string;
    description: string;
    timeZone: string;
    nextRun: string | null;
};

type AuditSealStatusProps = {
    lastSealedDay: string | null;
    pendingUploads: number;
    lastUploadError: string | null;
    offsiteConfigured: boolean;
    alertsUndeliverable: boolean;
    schedule: SealSchedule;
};

const sealSteps = (schedule: SealSchedule) => [
    {icon: Lock, title: "Sealed once a day is over", text: `${schedule.description} (${schedule.timeZone}), each finished day (midnight to midnight UTC) gets a fingerprint linked to the day before. Changing an old event breaks the chain.`},
    {icon: CloudUpload, title: "Copied off-site", text: "Right after sealing, each day is encrypted and stored in the channel chosen in Settings, Audit tab. A failed upload is retried at the next run."},
    {icon: ShieldCheck, title: "Verify integrity", text: "Recomputes every fingerprint still in the database. A difference is logged as a critical event (9803)."},
];

function useNow(): Date | null {
    const [now, setNow] = useState<Date | null>(null);
    useEffect(() => setNow(new Date()), []);
    return now;
}

const SealExplanation = ({schedule, now}: {schedule: SealSchedule; now: Date | null}) => (
    <Popover>
        <PopoverTrigger asChild>
            <button type="button" className="text-muted-foreground inline-flex items-center gap-1 underline-offset-4 hover:underline">
                <Info className="h-4 w-4"/>How does it work?
            </button>
        </PopoverTrigger>
        <PopoverContent className="w-80 p-0" align="start">
            <div className="border-b px-4 py-3">
                <p className="text-sm font-semibold">How integrity works</p>
                <p className="text-muted-foreground text-xs">Events can never be edited or deleted.</p>
            </div>
            <ul className="flex flex-col gap-3 px-4 py-3">
                {sealSteps(schedule).map(({icon: Icon, title, text}) => (
                    <li key={title} className="flex gap-3">
                        <div className="bg-primary/10 text-primary mt-0.5 h-fit rounded-md p-1.5"><Icon className="h-4 w-4"/></div>
                        <div className="flex flex-col gap-0.5">
                            <span className="text-sm font-medium">{title}</span>
                            <span className="text-muted-foreground text-xs leading-relaxed">{text}</span>
                        </div>
                    </li>
                ))}
            </ul>
            <div className="text-muted-foreground border-t px-4 py-3 text-xs leading-relaxed">
                {schedule.nextRun && now && <p>Next run: <span className="text-foreground">{new Date(schedule.nextRun).toLocaleString()}</span> ({timeUntil(now, new Date(schedule.nextRun))}).</p>}
                <p>Schedule set by <code className="font-mono">AUDIT_SEAL_CRON</code> (<code className="font-mono">{schedule.expression}</code>).</p>
            </div>
        </PopoverContent>
    </Popover>
);

export const AuditSealStatus = ({lastSealedDay, pendingUploads, lastUploadError, offsiteConfigured, alertsUndeliverable, schedule}: AuditSealStatusProps) => {
    const [verifying, setVerifying] = useState(false);
    const now = useNow();

    const verify = async () => {
        setVerifying(true);
        const result = await verifyAllSealsAction();
        setVerifying(false);
        if (!result?.data) {
            toast.error(result?.serverError ?? "Verification failed");
        } else if (result.data.failed.length > 0) {
            toast.error(`Integrity check failed for ${result.data.failed.join(", ")}`);
        } else if (result.data.checked === 0) {
            toast.info("Nothing to verify yet: no day has been sealed.");
        } else {
            toast.success(`${result.data.checked} sealed day(s) verified: no change detected.`);
        }
    };

    return (
        <div className="flex flex-col gap-2">
            {!offsiteConfigured && (
                <Alert variant="destructive">
                    <AlertTriangle className="h-4 w-4"/>
                    <AlertDescription>
                        <p>No off-site copy configured. Choose a storage channel in <Link className="underline" href="/dashboard/admin/settings?tab=audit">Settings → Audit</Link>.</p>
                    </AlertDescription>
                </Alert>
            )}
            {alertsUndeliverable && (
                <Alert variant="destructive">
                    <AlertTriangle className="h-4 w-4"/>
                    <AlertDescription>
                        <p>Audit alerts are not sent: their notification channel is missing or disabled. Choose an active one in <Link className="underline" href="/dashboard/admin/settings?tab=audit">Settings → Audit</Link>.</p>
                    </AlertDescription>
                </Alert>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-4 py-3 text-sm">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="flex items-center gap-2 font-medium">
                        <ShieldCheck className="text-primary h-4 w-4"/>
                        {lastSealedDay ? `Integrity sealed through ${lastSealedDay}` : "Not sealed yet: a day is sealed once it is over"}
                    </span>
                    {offsiteConfigured && lastSealedDay && (
                        <span className="text-muted-foreground">{pendingUploads > 0 ? `${pendingUploads} day(s) waiting for the off-site copy` : "Off-site copy up to date"}</span>
                    )}
                    {schedule.nextRun && now && (
                        <span className="text-muted-foreground" title={new Date(schedule.nextRun).toLocaleString()}>Next seal {timeUntil(now, new Date(schedule.nextRun))}</span>
                    )}
                    {lastUploadError && <span className="text-destructive">Last upload error: {lastUploadError}</span>}
                    <SealExplanation schedule={schedule} now={now}/>
                </div>
                <ButtonWithLoading variant="outline" size="sm" isPending={verifying} onClick={verify}>Verify integrity</ButtonWithLoading>
            </div>
        </div>
    );
};
