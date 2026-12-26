import {PageParams} from "@/types/next";
import {Page, PageActions, PageContent, PageHeader, PageTitle} from "@/features/layout/components/page";
import {db} from "@/db";
import {desc, isNull} from "drizzle-orm";
import {AdminUserList} from "@/features/users/components/admin-user-list";
import {AdminUserAddModal} from "@/features/users/components/admin-user-add-modal";
import {SUPPORTED_PROVIDERS} from "@/lib/auth/config";
import {getSettings} from "@/db/services/setting";
import {isSmtpConfigured} from "@/lib/email/helpers";
import {resolveAvatarUrl} from "@/utils/resolve-avatar-url";
import {currentUser} from "@/lib/auth/current-user";
import {computeSystemPermissions} from "@/lib/acl/system-acl";
import {User} from "@/db/schema/02_user";
import {requireAdmin} from "@/lib/acl/require-admin";

export default async function RoutePage(props: PageParams<{}>) {
    await requireAdmin();
    const user = (await currentUser()) as User;

    const [settings, users] = await Promise.all([
        getSettings(),
        db.query.user.findMany({
            where: (fields) => isNull(fields.deletedAt),
            orderBy: (fields) => desc(fields.createdAt),
        }),
    ]);

    const avatarUrls = Object.fromEntries(
        users.map((u) => [u.id, resolveAvatarUrl(u)])
    );

    const organizations = await db.query.organization.findMany({
        with: {
            members: true,
        },
    });

    const credentialProvider = SUPPORTED_PROVIDERS.find(p => p.id === 'credential');
    const isPasswordAuthEnabled = credentialProvider?.isActive || false;
    const canSendEmail = isSmtpConfigured(settings);

    const systemPermissions = computeSystemPermissions(user);

    return (
        <Page>
            <PageHeader className="flex flex-col">
                <div className="flex justify-between">
                    <PageTitle className="mb-3">Active users</PageTitle>
                    {systemPermissions.isSuperAdmin && (
                        <PageActions>
                            <AdminUserAddModal organizations={organizations} canSendEmail={canSendEmail}
                                               isPasswordAuthEnabled={isPasswordAuthEnabled}/>
                        </PageActions>
                    )}
                </div>
            </PageHeader>
            <PageContent className="flex flex-col gap-5">
                <AdminUserList users={users} isPasswordAuthEnabled={isPasswordAuthEnabled} canSendEmail={canSendEmail}
                               avatarUrls={avatarUrls}/>
            </PageContent>
        </Page>
    );
}


