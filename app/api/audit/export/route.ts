import {NextResponse} from "next/server";
import {currentUser} from "@/lib/auth/current-user";
import {ForbiddenError} from "@/lib/safe-actions/actions";
import {AuditFiltersSchema} from "@/features/audit/actions/audit-list.schema";
import {assertAuditScope, buildAuditConditions, isInstanceAdmin, NEWEST_FIRST} from "@/features/audit/scope";
import {exportStream, type ExportFormat} from "@/features/audit/export";
import {beginAttempt, endAttempt} from "@/features/audit/attempt";
import {userActor} from "@/features/audit/action-audit";
import {requestContext} from "@/features/audit/types";

const LIST_KEYS = ["category", "code", "severity", "outcome", "actorType", "source", "organizationId"];

export async function GET(request: Request) {
    const user = await currentUser();
    if (!user || user.banned || user.role === "pending") {
        return NextResponse.json({error: "Unauthorized"}, {status: 401});
    }
    const params = new URL(request.url).searchParams;
    const format: ExportFormat = params.get("format") === "csv" ? "csv" : "jsonl";
    const raw: Record<string, unknown> = {
        scope: params.get("scope") === "organization" ? {kind: "organization", organizationId: params.get("scopeOrganizationId")} : {kind: "instance"},
    };
    for (const [key, value] of params) {
        if (["format", "scope", "scopeOrganizationId"].includes(key)) continue;
        raw[key] = LIST_KEYS.includes(key) ? params.getAll(key) : value || undefined;
    }
    const parsed = AuditFiltersSchema.safeParse(raw);
    if (!parsed.success) return NextResponse.json({error: "Invalid filters"}, {status: 400});
    try {
        await assertAuditScope(user, parsed.data.scope);
    } catch (error) {
        if (error instanceof ForbiddenError) return NextResponse.json({error: error.message}, {status: 403});
        throw error;
    }
    const context = requestContext(request.headers, "ui");
    const scope = parsed.data.scope;
    const handle = await beginAttempt({
        code: 9805,
        type: scope.kind === "organization" ? "organization" : undefined,
        inputIds: scope.kind === "organization" ? [scope.organizationId] : [],
        inputData: {format, filters: parsed.data},
        actor: userActor(user),
        context,
    });
    const stream = exportStream(buildAuditConditions(parsed.data), NEWEST_FIRST, format, isInstanceAdmin(user), {
        onDone: (count) => endAttempt(handle, {outcome: "success", data: {count, format}}),
        onAbort: (count) => endAttempt(handle, {outcome: "failure", error: "Export aborted by the client", data: {count, format}}),
    });
    const stamp = new Date().toISOString().slice(0, 10);
    return new Response(stream, {
        headers: {
            "Content-Type": format === "csv" ? "text/csv; charset=utf-8" : "application/x-ndjson; charset=utf-8",
            "Content-Disposition": `attachment; filename="audit-${stamp}.${format}"`,
            "Cache-Control": "no-store",
        },
    });
}
