"use client";

import {type ReactNode, useEffect, useState} from "react";
import {Activity, AlertCircle, Bell, BookOpen, Braces, Download, Eye, FileText, GitCompareArrows, History, Target, User} from "lucide-react";
import {Button} from "@/components/ui/button";
import {Badge} from "@/components/ui/badge";
import {Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger} from "@/components/ui/dialog";
import {Tabs, TabsContent, TabsList, TabsTrigger} from "@/components/ui/tabs";
import {CodeSnippet} from "@/components/common/code-snippet";
import {humanReadableDate} from "@/utils/date-formatting";
import {AUDIT_CATALOG, auditCategory, auditDocUrl} from "@/features/audit/catalog";
import {fetchAuditAttemptAction, type AuditEventRow} from "@/features/audit/actions/audit-list.action";
import type {AuditScope} from "@/features/audit/actions/audit-list.schema";
import {auditSummary, humanizeKey, notificationEventLabel, OUTCOME_CLASS, SEVERITY_CLASS} from "@/features/audit/components/audit-format";
import {notificationProviders} from "@/features/channel/components/channels-notification-helper";
import {ACTOR_LABELS, CATEGORY_LABELS, SOURCE_LABELS} from "@/features/audit/filters-config";
import {cn} from "@/lib/utils";

type AuditLogModalProps = {
    event: AuditEventRow;
    scope: AuditScope;
    trigger?: "icon" | "summary";
};

type Changes = Record<string, [unknown, unknown] | "changed">;
type Delivery = {
    event?: string | null;
    provider?: string;
    providerName?: string;
    title?: string;
    message?: string;
    payload?: Record<string, unknown> | null;
    providerResponse?: unknown;
    policyId?: string | null;
};
type EventData = {
    changes?: Changes;
    error?: string;
    actor?: {apiKey?: {name?: string | null}};
    target?: unknown;
    targets?: unknown;
    notification?: Delivery;
    [key: string]: unknown;
};

const SHOWN_ELSEWHERE = new Set(["changes", "error", "actor", "target"]);

const isEmpty = (value: unknown) => value === null || value === undefined || value === "" || String(value).toLowerCase() === "null";
const isIdLike = (key: string, value: unknown) => /id$/i.test(key) || (typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(value));

const show = (value: unknown) => (value === null || value === undefined || value === "" ? "none" : typeof value === "object" ? JSON.stringify(value) : String(value));

function downloadJson(event: AuditEventRow) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(event, null, 2)], {type: "application/json"}));
    const link = document.createElement("a");
    link.href = url;
    link.download = `audit-${event.code}-${event.id}.json`;
    link.click();
    URL.revokeObjectURL(url);
}

const Connector = () => <div className="bg-border relative z-0 mx-auto -my-4 h-6 w-px"/>;

const Section = ({icon, title, subtitle, aside, tone = "primary", first = false, children}: {icon: ReactNode; title: string; subtitle?: string; aside?: ReactNode; tone?: "primary" | "destructive"; first?: boolean; children: ReactNode}) => (
    <div className={cn("bg-card relative flex flex-col rounded-xl border shadow-sm", tone === "destructive" && "border-destructive/30")}>
        {!first && <div className={cn("border-background absolute -top-1.5 left-1/2 z-10 h-3 w-3 -translate-x-1/2 rounded-full border-2", tone === "destructive" ? "bg-destructive" : "bg-primary")}/>}
        <div className={cn("flex items-center gap-2 rounded-t-xl border-b px-4 py-2.5", tone === "destructive" ? "border-destructive/10 bg-destructive/10" : "bg-primary/5")}>
            <div className={cn("rounded-md p-1", tone === "destructive" ? "bg-destructive/20 text-destructive" : "bg-primary/10 text-primary")}>{icon}</div>
            <span className={cn("text-sm font-semibold", tone === "destructive" ? "text-destructive" : "text-primary")}>{title}</span>
            {subtitle && <span className="text-muted-foreground text-xs">· {subtitle}</span>}
            {aside && <div className="ml-auto">{aside}</div>}
        </div>
        <div className="flex flex-col">{children}</div>
    </div>
);

const Row = ({label, children, mono = false, block = false}: {label: string; children: ReactNode; mono?: boolean; block?: boolean}) => (
    <div className={cn("border-border/50 flex flex-col justify-between gap-1 border-b px-4 py-3 last:border-b-0", !block && "sm:flex-row sm:items-center sm:gap-4")}>
        <span className="text-muted-foreground min-w-28 text-xs font-medium">{label}</span>
        <span className={cn("flex-1 text-sm", block ? "leading-relaxed whitespace-pre-line" : "break-all sm:text-right", mono && "text-muted-foreground font-mono text-xs")}>{children}</span>
    </div>
);

const NotificationSections = ({event, delivery, error}: {event: AuditEventRow; delivery: Delivery; error?: string}) => {
    const provider = notificationProviders.find((item) => item.value === delivery.provider);
    const ProviderIcon = provider?.icon;
    const content = Object.entries(delivery.payload ?? {}).filter(([, value]) => !isEmpty(value));
    const delivered = event.code === 8501;
    return (
        <>
            <Section
                first
                icon={ProviderIcon ? <ProviderIcon className="h-4 w-4"/> : <Bell className="h-4 w-4"/>}
                title={delivery.providerName ?? event.targetLabel ?? "Channel"}
                subtitle={provider?.label ?? delivery.provider}
                aside={<Badge variant="outline" className={OUTCOME_CLASS[delivered ? "success" : "failure"]}>{delivered ? "Delivered" : "Failed"}</Badge>}
            >
                <Row label="Event">{notificationEventLabel(delivery.event)}</Row>
                {delivery.title && <Row label="Title">{delivery.title}</Row>}
                {delivery.message && <Row label="Message" block>{delivery.message}</Row>}
            </Section>

            {content.length > 0 && (
                <>
                    <Connector/>
                    <Section icon={<FileText className="h-4 w-4"/>} title="Content">
                        {content.map(([key, value]) => key === "error"
                            ? <Row key={key} label="Error"><span className="text-destructive">{show(value)}</span></Row>
                            : <Row key={key} label={humanizeKey(key)} mono={isIdLike(key, value)}>{show(value)}</Row>)}
                    </Section>
                </>
            )}

            {error && (
                <>
                    <Connector/>
                    <Section icon={<AlertCircle className="h-4 w-4"/>} title="Delivery failed" tone="destructive">
                        <div className="text-destructive px-4 py-3 font-mono text-sm break-all">{error}</div>
                    </Section>
                </>
            )}

            <Connector/>
            <Section icon={<Activity className="h-4 w-4"/>} title="Event">
                <Row label="Code"><span className="font-mono">{event.code}</span> · <span className="text-muted-foreground font-mono">{AUDIT_CATALOG[event.code]?.key ?? "unknown"}</span></Row>
                <Row label="Occurred at">{humanReadableDate(event.occurredAt)} <span className="text-muted-foreground">({new Date(event.occurredAt).toISOString()})</span></Row>
                <Row label="Organization">{event.organizationName ?? (event.organizationId ? event.organizationId : "Instance")}</Row>
                {!isEmpty(delivery.providerResponse) && <Row label="Provider response" mono>{show(delivery.providerResponse)}</Row>}
                {event.targetId && <Row label="Channel ID" mono>{event.targetId}</Row>}
                {delivery.policyId && <Row label="Alert policy ID" mono>{delivery.policyId}</Row>}
            </Section>
        </>
    );
};

export const AuditLogModal = ({event, scope, trigger = "icon"}: AuditLogModalProps) => {
    const [open, setOpen] = useState(false);
    const [attempt, setAttempt] = useState<AuditEventRow[]>([]);
    const entry = AUDIT_CATALOG[event.code];
    const data = (event.data ?? {}) as EventData;
    const attemptId = event.attemptId ?? (event.outcome === "started" ? event.id : null);
    const changes = Object.entries(data.changes ?? {});
    const details = Object.entries(data).filter(([key]) => !SHOWN_ELSEWHERE.has(key));
    const showActor = event.actorType !== "system" || Boolean(event.ip || event.userAgent);

    useEffect(() => {
        if (!open || !attemptId) return;
        fetchAuditAttemptAction({scope, attemptId}).then((result) => setAttempt(result?.data ?? []));
    }, [open, attemptId, scope]);

    return (
        <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
                {trigger === "summary" ? (
                    <button type="button" className="block w-full max-w-[16rem] truncate text-left hover:underline lg:max-w-xs xl:max-w-sm 2xl:max-w-xl" title={auditSummary(event)}>
                        {auditSummary(event)}
                    </button>
                ) : (
                    <Button variant="outline" className="data-[state=open]:bg-primary/10 relative h-8 w-8 rounded-lg p-0" aria-label="Event details">
                        <Eye className="h-4 w-4"/>
                    </Button>
                )}
            </DialogTrigger>
            <DialogContent className="bg-background sm:max-w-2xl">
                <DialogHeader className="gap-2">
                    <DialogTitle className="flex flex-wrap items-center gap-2">
                        <Badge variant="outline" className="font-mono">{event.code}</Badge>
                        {entry?.title ?? "Unknown event"}
                    </DialogTitle>
                    <DialogDescription>{auditSummary(event)}</DialogDescription>
                    <div className="flex flex-wrap gap-2">
                        <Badge variant="outline" className={`capitalize ${SEVERITY_CLASS[event.severity] ?? ""}`}>{event.severity}</Badge>
                        <Badge variant="outline" className={`capitalize ${OUTCOME_CLASS[event.outcome] ?? ""}`}>{event.outcome}</Badge>
                        <Badge variant="secondary">{SOURCE_LABELS[event.source] ?? event.source}</Badge>
                    </div>
                </DialogHeader>

                <Tabs defaultValue="formatted" className="gap-3">
                    <TabsList className="w-full">
                        <TabsTrigger value="formatted" className="w-full">Formatted</TabsTrigger>
                        <TabsTrigger value="json" className="w-full">JSON</TabsTrigger>
                    </TabsList>

                    <TabsContent value="formatted">
                        {typeof data.notification === "object" && data.notification !== null ? (
                            <div className="mt-1 max-h-[60vh] space-y-4 overflow-y-auto px-1 pt-2 pb-2">
                                <NotificationSections event={event} delivery={data.notification} error={data.error}/>
                            </div>
                        ) : (
                            <div className="mt-1 max-h-[60vh] space-y-4 overflow-y-auto px-1 pt-2 pb-2">
                                <Section icon={<Activity className="h-4 w-4"/>} title="Event" first>
                                    <Row label="Code"><span className="font-mono">{event.code}</span> · <span className="text-muted-foreground font-mono">{entry?.key ?? "unknown"}</span></Row>
                                    <Row label="Category">{CATEGORY_LABELS[auditCategory(event.code)]}</Row>
                                    <Row label="Occurred at">{humanReadableDate(event.occurredAt)} <span className="text-muted-foreground">({new Date(event.occurredAt).toISOString()})</span></Row>
                                </Section>

                                {showActor && (
                                    <>
                                        <Connector/>
                                        <Section icon={<User className="h-4 w-4"/>} title="Actor">
                                            <Row label="Who">{event.actorLabel ?? "Unknown"}</Row>
                                            <Row label="Type">{ACTOR_LABELS[event.actorType] ?? event.actorType}{data.actor?.apiKey?.name ? ` · key ${data.actor.apiKey.name}` : ""}</Row>
                                            {event.actorId && <Row label="ID" mono>{event.actorId}</Row>}
                                            {event.ip && <Row label="IP address" mono>{event.ip}</Row>}
                                            {event.userAgent && <Row label="User agent" mono>{event.userAgent}</Row>}
                                        </Section>
                                    </>
                                )}

                                {(event.targetType || event.organizationId) && (
                                    <>
                                        <Connector/>
                                        <Section icon={<Target className="h-4 w-4"/>} title="Target">
                                            {event.targetType && <Row label="Object">{event.targetLabel ?? "Unknown"} <span className="text-muted-foreground">({event.targetType.replace("_", " ")})</span></Row>}
                                            {event.targetId && <Row label="ID" mono>{event.targetId}</Row>}
                                            <Row label="Organization">{event.organizationName ?? (event.organizationId ? event.organizationId : "Instance")}</Row>
                                        </Section>
                                    </>
                                )}

                                {changes.length > 0 && (
                                    <>
                                        <Connector/>
                                        <Section icon={<GitCompareArrows className="h-4 w-4"/>} title="Changes">
                                            {changes.map(([field, change]) => (
                                                <Row key={field} label={field}>
                                                    {change === "changed"
                                                        ? <span className="text-muted-foreground italic">changed (secret, value not stored)</span>
                                                        : <span className="font-mono"><span className="text-muted-foreground line-through">{show(change[0])}</span> → {show(change[1])}</span>}
                                                </Row>
                                            ))}
                                        </Section>
                                    </>
                                )}

                                {data.error && (
                                    <>
                                        <Connector/>
                                        <Section icon={<AlertCircle className="h-4 w-4"/>} title="Error" tone="destructive">
                                            <div className="text-destructive px-4 py-3 font-mono text-sm">{data.error}</div>
                                        </Section>
                                    </>
                                )}

                                {details.length > 0 && (
                                    <>
                                        <Connector/>
                                        <Section icon={<Braces className="h-4 w-4"/>} title="Details">
                                            {details.map(([key, value]) => <Row key={key} label={key} mono>{show(value)}</Row>)}
                                        </Section>
                                    </>
                                )}

                                {attempt.length > 1 && (
                                    <>
                                        <Connector/>
                                        <Section icon={<History className="h-4 w-4"/>} title="Attempt">
                                            {attempt.map((step) => (
                                                <Row key={step.id} label={new Date(step.occurredAt).toISOString()}>
                                                    <Badge variant="outline" className={`capitalize ${OUTCOME_CLASS[step.outcome] ?? ""}`}>{step.outcome}</Badge>
                                                </Row>
                                            ))}
                                        </Section>
                                    </>
                                )}
                            </div>
                        )}
                    </TabsContent>

                    <TabsContent value="json">
                        <div className="mt-1 max-h-[60vh] overflow-y-auto">
                            <CodeSnippet title="Raw event" code={JSON.stringify(event, null, 2)}/>
                        </div>
                    </TabsContent>
                </Tabs>

                <div className="flex flex-wrap justify-end gap-2 border-t pt-3">
                    <Button variant="outline" size="sm" asChild>
                        <a href={auditDocUrl(event.code)} target="_blank" rel="noreferrer"><BookOpen className="h-4 w-4"/>Documentation</a>
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => downloadJson(event)}><Download className="h-4 w-4"/>Download JSON</Button>
                </div>
            </DialogContent>
        </Dialog>
    );
};
