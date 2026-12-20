import {NextResponse} from "next/server";
import {z} from "zod";
import {withApiKey} from "@/lib/api-v1/middleware";
import {logger} from "@/lib/logger";
import type {ApiKeyContext} from "@/lib/api-v1/types";
import {parseJsonBody} from "@/lib/api-v1/validation/json-body";
import {requireDatabaseAccess, stripDatabaseConfigForApi} from "@/lib/api-v1/services/databases";
import {setBackupPaused} from "@/features/database/services/backup-pause.service";

const log = logger.child({module: "api/v1/databases/[id]/backup-pause"});

const BackupPauseSchema = z.object({
    paused: z.boolean(),
});

export const PUT = withApiKey(
    async (req: Request, ctx: ApiKeyContext, params?: Record<string, string>) => {
        try {
            const guard = await requireDatabaseAccess(params, ctx.user);
            if (!guard.ok) return guard.response;

            const body = await parseJsonBody(req, BackupPauseSchema);
            if (!body.ok) return body.response;

            const updated = await setBackupPaused(guard.data.id, body.data.paused);
            if (!updated) return NextResponse.json({error: "Not found"}, {status: 404});
            return NextResponse.json({data: stripDatabaseConfigForApi(updated)});
        } catch (error) {
            log.error({error}, "Error in PUT backup-pause");
            return NextResponse.json({error: "Internal server error"}, {status: 500});
        }
    }, {code: 5021, target: {type: "database"}, input: (body) => ({paused: body?.paused})}
);
