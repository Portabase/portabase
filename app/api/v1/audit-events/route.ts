import {NextResponse} from "next/server";
import {withApiKey} from "@/lib/api-v1/middleware";
import type {ApiKeyContext} from "@/lib/api-v1/types";
import {logger} from "@/lib/logger";
import {parseAuditQuery} from "@/features/audit/actions/audit-list.schema";
import {auditPage, decodeCursor, encodeCursor} from "@/features/audit/export";
import {buildAuditConditions, NEWEST_FIRST} from "@/features/audit/scope";

const log = logger.child({module: "api/v1/audit-events"});

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 1000;

export const GET = withApiKey(async (req: Request, ctx: ApiKeyContext) => {
    try {
        const params = new URL(req.url).searchParams;
        const parsed = parseAuditQuery(params, ["limit", "cursor"]);
        if (!parsed.success) return NextResponse.json({error: "Invalid filters"}, {status: 400});
        const limit = Number(params.get("limit") ?? DEFAULT_LIMIT);
        if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
            return NextResponse.json({error: `limit must be an integer between 1 and ${MAX_LIMIT}`}, {status: 400});
        }
        const cursorParam = params.get("cursor");
        const cursor = cursorParam ? decodeCursor(cursorParam) : null;
        if (cursorParam && !cursor) return NextResponse.json({error: "Invalid cursor"}, {status: 400});

        const instanceAdmin = ctx.user.permissions.isSuperAdmin || ctx.user.permissions.isAdmin;
        const scope = parsed.data.scope;
        const allowed = instanceAdmin
            || (scope.kind === "organization" && ctx.organizations.some((organization) => organization.id === scope.organizationId && organization.permissions.canManageSettings));
        if (!allowed) return NextResponse.json({error: "Forbidden"}, {status: 403});

        const {rows, next} = await auditPage(buildAuditConditions(parsed.data), NEWEST_FIRST, cursor, limit, instanceAdmin);
        return NextResponse.json({data: {events: rows, nextCursor: next ? encodeCursor(next) : null}});
    } catch (error) {
        log.error({error}, "Error in GET /api/v1/audit-events");
        return NextResponse.json({error: "Internal server error"}, {status: 500});
    }
}, false);
