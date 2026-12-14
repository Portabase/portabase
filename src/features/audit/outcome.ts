import {AUDIT_CATALOG} from "@/features/audit/catalog";
import {auditSummary} from "@/features/audit/components/audit-format";
import type {AuditOutcome} from "@/features/audit/types";

export const SECOND_FACTOR_REQUIRED = 1024;
const SIGN_IN_METHOD_LINKED = 1050;

type AuthPathCodes = {code: number; failureCode?: number};

export type AuthResult = {
    error: {status: number; message?: string} | null;
    body: unknown;
    signedIn: boolean;
    redirectError?: string | null;
    link?: {completed: boolean};
};

export type AuthClassification = {outcome: AuditOutcome; code: number; attributeToSession: boolean; error?: string};

export function classifyAuthResult(entry: AuthPathCodes, result: AuthResult): AuthClassification {
    const failureCode = entry.failureCode ?? entry.code;
    if (result.link) {
        return result.link.completed
            ? {outcome: "success", code: SIGN_IN_METHOD_LINKED, attributeToSession: false}
            : {outcome: "failure", code: SIGN_IN_METHOD_LINKED, attributeToSession: false, error: result.redirectError ?? result.error?.message};
    }
    if (result.error && result.error.status >= 300 && result.error.status < 400) {
        return result.signedIn
            ? {outcome: "success", code: entry.code, attributeToSession: true}
            : {outcome: "failure", code: failureCode, attributeToSession: false, error: result.redirectError ?? "Redirected without a session"};
    }
    if (result.error) {
        const refused = !entry.failureCode && (result.error.status === 401 || result.error.status === 403);
        return {outcome: refused ? "denied" : "failure", code: failureCode, attributeToSession: false, error: result.error.message ?? String(result.error.status)};
    }
    if ((result.body as {twoFactorRedirect?: boolean} | null)?.twoFactorRedirect) {
        return {outcome: "success", code: SECOND_FACTOR_REQUIRED, attributeToSession: true};
    }
    return {outcome: "success", code: entry.code, attributeToSession: result.signedIn};
}

type ActionResult = {
    success: boolean;
    data?: {success?: boolean; actionError?: {status?: number; message?: string}; message?: unknown} | null;
    serverError?: unknown;
    validationErrors?: unknown;
};

export function actionOutcome(result: ActionResult, denied: boolean): {outcome: AuditOutcome; error?: string} {
    if (denied) return {outcome: "denied", error: typeof result.serverError === "string" ? result.serverError : undefined};
    if (result.success && result.data?.success !== false) return {outcome: "success"};
    const status = result.data?.actionError?.status;
    const error = result.data?.actionError?.message
        ?? (typeof result.data?.message === "string" ? result.data.message : undefined)
        ?? (typeof result.serverError === "string" ? result.serverError : undefined)
        ?? (result.validationErrors ? "Invalid input" : undefined);
    return {outcome: status === 401 || status === 403 ? "denied" : "failure", error};
}

type AlertRow = {code: number; outcome: string; actorType: string; actorLabel: string | null; targetLabel: string | null; data: unknown};

export function alertText(row: AlertRow, skipped: number): {title: string; message: string} {
    const entry = AUDIT_CATALOG[row.code];
    return {
        title: `[${row.code}] ${entry?.title ?? "Audit event"}${row.outcome === "success" ? "" : ` (${row.outcome})`}`,
        message: `${auditSummary(row)}${skipped > 0 ? ` (${skipped} similar events skipped)` : ""}`,
    };
}
