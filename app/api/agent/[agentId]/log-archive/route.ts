import {NextResponse} from "next/server";
import {getDatabaseOrThrow, withAgentCheck} from "../backup/helpers";
import {logger} from "@/lib/logger";
import {declareArchive, declareBodySchema} from "@/features/database/services/log-archive.service";

const log = logger.child({module: "api/agent/log-archive"});

const MAX_DECLARE_BYTES = 64 * 1024;

export const POST = withAgentCheck(async (request: Request, {agent}: { agent: any }) => {
    try {
        const raw = await request.arrayBuffer();
        if (raw.byteLength > MAX_DECLARE_BYTES) {
            return NextResponse.json({error: "Log archive declaration too large"}, {status: 413});
        }
        const parsed = declareBodySchema.safeParse(await new Response(raw).json().catch(() => null));
        if (!parsed.success) {
            return NextResponse.json({error: "Invalid log archive declaration"}, {status: 400});
        }
        const database = await getDatabaseOrThrow(parsed.data.generatedId, agent.id);
        const result = await declareArchive(database, parsed.data);
        if (result.kind === "notEnabled") {
            return NextResponse.json({error: "PITR is not enabled for this source", cursor: null}, {status: 409});
        }
        if (result.kind === "conflict") {
            return NextResponse.json({cursor: result.cursor}, {status: 409});
        }
        return NextResponse.json({archiveId: result.archiveId, copies: result.copies}, {status: 200});
    } catch (error) {
        if (error instanceof Response) return error;
        log.error({error}, "Error in POST log archive");
        return NextResponse.json({error: "Internal server error"}, {status: 500});
    }
});
