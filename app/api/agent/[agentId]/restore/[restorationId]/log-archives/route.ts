import {NextResponse} from "next/server";
import {and, eq} from "drizzle-orm";
import {db} from "@/db";
import * as drizzleDb from "@/db";
import {logger} from "@/lib/logger";
import {isUUID} from "@/utils/text";
import {Agent} from "@/db/schema/08_agent";
import {getAgentKey} from "@/features/agents/utils/keys.server";
import {buildLogArchivePage} from "@/features/agents/utils/status/restoration.helpers";
import {withAgentCheck} from "../../../backup/helpers";

const log = logger.child({module: "api/agent/restore/log-archives"});

const MAX_PAGE_SIZE = 100;

export const GET = withAgentCheck(async (
    request: Request,
    {params, agent}: { params: Promise<{ agentId: string; restorationId: string }>; agent: Agent },
) => {
    try {
        const {restorationId} = await params;
        const query = new URL(request.url).searchParams;
        const offset = Number(query.get("offset") ?? "0");
        const limit = Number(query.get("limit") ?? "100");
        if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) {
            return NextResponse.json({error: `offset must be a non-negative integer and limit between 1 and ${MAX_PAGE_SIZE}`}, {status: 400});
        }
        const restoration = isUUID(restorationId)
            ? await db.query.restoration.findFirst({
                where: and(
                    eq(drizzleDb.schemas.restoration.id, restorationId),
                    eq(drizzleDb.schemas.restoration.status, "ongoing"),
                    eq(drizzleDb.schemas.restoration.logReplay, true),
                ),
                with: {database: {columns: {agentId: true}}, backupStorage: true},
            })
            : undefined;
        if (!restoration || restoration.database?.agentId !== agent.id) {
            return NextResponse.json({error: "Restoration not found"}, {status: 404});
        }
        const page = await buildLogArchivePage(restoration, agent, await getAgentKey(agent).catch(() => null), offset, limit);
        if ("error" in page) {
            log.warn({restorationId: restoration.id, reason: page.error}, "Refused a log archive page");
            return NextResponse.json({error: page.error}, {status: 409});
        }
        return NextResponse.json(page, {status: 200});
    } catch (error) {
        log.error({error}, "Error in GET log archives page");
        return NextResponse.json({error: "Internal server error"}, {status: 500});
    }
});
