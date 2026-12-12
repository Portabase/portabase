import {NextResponse} from "next/server";
import {getDatabaseOrThrow, withAgentCheck} from "../../backup/helpers";
import {logger} from "@/lib/logger";
import {finishArchive, finishBodySchema} from "@/features/database/services/log-archive.service";

const log = logger.child({module: "api/agent/log-archive/finish"});

export const PATCH = withAgentCheck(async (
    request: Request,
    {params, agent}: { params: Promise<{ agentId: string; archiveId: string }>; agent: any },
) => {
    try {
        const parsed = finishBodySchema.safeParse(await request.json().catch(() => null));
        if (!parsed.success) {
            return NextResponse.json({error: "Invalid finish body"}, {status: 400});
        }
        const database = await getDatabaseOrThrow(parsed.data.generatedId, agent.id);
        const result = await finishArchive(database, (await params).archiveId, parsed.data.status);
        if (!result) return NextResponse.json({error: "Log archive not found"}, {status: 404});
        return NextResponse.json(result, {status: 200});
    } catch (error) {
        if (error instanceof Response) return error;
        log.error({error}, "Error in PATCH log archive");
        return NextResponse.json({error: "Internal server error"}, {status: 500});
    }
});
