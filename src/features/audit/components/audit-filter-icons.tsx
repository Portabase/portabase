"use client";

import type {ReactNode} from "react";
import {Bot, Building2, CircleCheck, Gauge, Hash, KeyRound, Layers, Monitor, Radio, Server, Shapes, User, UserX} from "lucide-react";
import type {GenericFilterConfig} from "@/components/common/filters/types";
import {cn} from "@/lib/utils";

const iconClass = "size-4 text-muted-foreground";

const FILTER_ICONS: Record<string, ReactNode> = {
    category: <Shapes className={iconClass}/>,
    code: <Hash className={iconClass}/>,
    severity: <Gauge className={iconClass}/>,
    outcome: <CircleCheck className={iconClass}/>,
    actorType: <User className={iconClass}/>,
    source: <Radio className={iconClass}/>,
    organizationId: <Building2 className={iconClass}/>,
};

const DOT_COLORS: Record<string, string> = {
    critical: "bg-red-500",
    warning: "bg-amber-500",
    info: "bg-slate-400",
    success: "bg-emerald-500",
    failure: "bg-red-500",
    denied: "bg-amber-500",
    interrupted: "bg-orange-400",
    started: "bg-slate-400",
};

const OPTION_ICONS: Record<string, ReactNode> = {
    user: <User className={iconClass}/>,
    api_key: <KeyRound className={iconClass}/>,
    agent: <Bot className={iconClass}/>,
    system: <Server className={iconClass}/>,
    anonymous: <UserX className={iconClass}/>,
    ui: <Monitor className={iconClass}/>,
    api: <KeyRound className={iconClass}/>,
    mcp: <Layers className={iconClass}/>,
};

function optionIcon(type: string, value: string): ReactNode {
    if (type === "severity" || type === "outcome") return <span className={cn("size-2 rounded-full", DOT_COLORS[value])}/>;
    if (type === "actorType" || type === "source") return OPTION_ICONS[value];
    return undefined;
}

export function withAuditFilterIcons(configs: GenericFilterConfig[]): GenericFilterConfig[] {
    return configs.map((config) => ({
        ...config,
        icon: FILTER_ICONS[config.type],
        options: config.options?.map((option) => ({...option, icon: optionIcon(config.type, option.value)})),
    }));
}
