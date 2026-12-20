import type {LogStreamHealth} from "@/db/schema/19_log-archive";
import {EDbmsSchema} from "@/db/schema/types";

export type PingLogStream = {
    state: "starting" | "streaming" | "stalled" | "broken" | "stopped";
    health?: LogStreamHealth;
    position?: string;
    lineage?: string;
    error?: string;
    gap?: { from: string; to: string };
};

export type databaseAgent = {
    name: string;
    dbms: EDbmsSchema;
    generatedId: string;
    pingStatus: boolean;
    method?: string;
    pitr?: boolean;
    logStream?: PingLogStream;
};

export type Body = {
    version: string;
    timezone?: string;
    databases: databaseAgent[];
};
