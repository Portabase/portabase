import {NextResponse} from "next/server";
import {getDatabaseOrThrow, withAgentCheck} from "../../../backup/helpers";
import {logger} from "@/lib/logger";
import {copyBodySchema, recordCopy} from "@/features/database/services/log-archive.service";

const log = logger.child({module: "api/agent/log-archive/storage"});

export const PATCH = withAgentCheck(async (
    request: Request,
    {params, agent}: { params: Promise<{ agentId: string; archiveId: string }>; agent: any },
) => {
    try {
        const parsed = copyBodySchema.safeParse(await request.json().catch(() => null));
        if (!parsed.success) {
            return NextResponse.json({error: "Invalid copy result"}, {status: 400});
        }
        const database = await getDatabaseOrThrow(parsed.data.generatedId, agent.id);
        const outcome = await recordCopy(database, (await params).archiveId, parsed.data, agent);
        if (outcome === "path_refused") return NextResponse.json({error: "path is not one of this source"}, {status: 400});
        if (outcome === "not_found") return NextResponse.json({error: "Log archive copy not found"}, {status: 404});
        if (outcome === "conflict") return NextResponse.json({error: "Log archive copy is not pending"}, {status: 409});
        return NextResponse.json({message: "Log archive copy updated"}, {status: 200});
    } catch (error) {
        if (error instanceof Response) return error;
        log.error({error}, "Error in PATCH log archive copy");
        return NextResponse.json({error: "Internal server error"}, {status: 500});
    }
});
