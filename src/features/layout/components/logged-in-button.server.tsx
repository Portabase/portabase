import { currentUser } from "@/lib/auth/current-user";
import { getAccounts, getSession } from "@/lib/auth/auth";
import { getActiveSessions } from "@/db/services/user";
import { LoggedInButtonClient } from "./logged-in-button";
import { SUPPORTED_PROVIDERS } from "@/lib/auth/config";
import { env } from "@/env.mjs";
import { resolveAvatarUrl } from "@/utils/resolve-avatar-url";

export const LoggedInButton = async () => {
    const [user, authSession, accounts] = await Promise.all([
        currentUser(),
        getSession(),
        getAccounts(),
    ]);

    if (!user) return null;

    const sessions = await getActiveSessions(user.id);
    const currentSession = sessions.find((session) => session.id === authSession?.session.id);

    if (!currentSession) return null;

    return (
        <LoggedInButtonClient
            user={user}
            sessions={sessions}
            currentSession={currentSession}
            accounts={accounts}
            providers={SUPPORTED_PROVIDERS.filter((p) => p.isActive)}
            apiEnabled={env.API_ENABLED}
            avatarUrl={resolveAvatarUrl(user)}
        />
    );
};
