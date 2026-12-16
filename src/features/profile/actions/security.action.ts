"use server";

import { ServerActionResult } from "@/types/action-type";
import { z } from "zod";
import { headers } from "next/headers";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { session } from "@/db/schema/02_user";
import { auth, getPasskeys, revokePasskey } from "@/lib/auth/auth";
import { userAction } from "@/lib/safe-actions/actions";

const RevokeSessionSchema = z.object({
    id: z.uuid(),
});

const RevokePasskeySchema = z.object({
    id: z.string(),
});


export const revokeSessionAction = userAction
    .metadata({audit: {code: 1040, input: (input) => ({sessionId: input?.id}), target: {type: "user"}}}).inputSchema(RevokeSessionSchema).action(async ({ parsedInput, ctx }): Promise<ServerActionResult<{}>> => {
    try {
        const ownSession = await db.query.session.findFirst({
            columns: { token: true },
            where: and(eq(session.id, parsedInput.id), eq(session.userId, ctx.user.id)),
        });

        if (!ownSession) {
            return {
                success: false,
                actionError: {
                    message: "session_not_found",
                },
            };
        }

        await auth.api.revokeSession({
            body: {
                token: ownSession.token,
            },
            headers: await headers(),
        });

        return {
            success: true,
            value: {},
            actionSuccess: {
                message: "session_revoked",
            },
        };
    } catch (error) {
        return {
            success: false,
            actionError: {
                message: "error_revoking_session",
                cause: error instanceof Error ? error.message : "Unknown error",
            },
        };
    }
});

export const revokeAllSessionsAction = userAction
    .metadata({audit: {code: 1041, target: {type: "user"}}}).action(async (): Promise<ServerActionResult<{}>> => {
    try {
        await auth.api.revokeOtherSessions({
            headers: await headers(),
        });

        return {
            success: true,
            value: {},
            actionSuccess: {
                message: "other_sessions_revoked",
            },
        };
    } catch (error) {
        return {
            success: false,
            actionError: {
                message: "error_revoking_other_sessions",
                cause: error instanceof Error ? error.message : "Unknown error",
            },
        };
    }
});


export const getPasskeysAction = userAction
    .metadata({audit: false}).action(async (): Promise<ServerActionResult<any[]>> => {
    try {
        const passkeys = await getPasskeys();
        return {
            success: true,
            value: passkeys || [],
            actionSuccess: {
                message: "passkeys_fetched",
            },
        };
    } catch (error) {
        return {
            success: false,
            actionError: {
                message: "error_fetching_passkeys",
                cause: error instanceof Error ? error.message : "Unknown error",
            },
        };
    }
});

export const revokePasskeyAction = userAction
    .metadata({audit: {code: 1031, input: (input) => ({passkeyId: input?.id}), target: {type: "user"}}}).inputSchema(RevokePasskeySchema).action(async ({ parsedInput }): Promise<ServerActionResult<{}>> => {
    try {
        await revokePasskey(parsedInput.id);
        return {
            success: true,
            value: {},
            actionSuccess: {
                message: "passkey_revoked",
            },
        };
    } catch (error) {
        return {
            success: false,
            actionError: {
                message: "error_revoking_passkey",
                cause: error instanceof Error ? error.message : "Unknown error",
            },
        };
    }
});