export type AuditSeverity = "critical" | "warning" | "info";
export type AuditRetention = "security" | "notification";
export type AuditCategory = "auth" | "users" | "organizations" | "projects" | "databases" | "backups" | "agents" | "channels" | "instance";

export type AuditCatalogEntry = {
    key: string;
    severity: AuditSeverity;
    title: string;
    template: string;
    templateWithoutTarget?: string;
    templateSelf?: string;
    statesOutcome?: boolean;
    retention: AuditRetention;
    deprecated?: true;
};

const entry = (key: string, severity: AuditSeverity, title: string, template: string, extra: Partial<AuditCatalogEntry> = {}): AuditCatalogEntry => ({
    key,
    severity,
    title,
    template,
    retention: "security",
    ...extra,
});

const notification = (key: string, severity: AuditSeverity, title: string, template: string, extra: Partial<AuditCatalogEntry> = {}): AuditCatalogEntry => ({
    key,
    severity,
    title,
    template,
    retention: "notification",
    ...extra,
});

export const AUDIT_CATALOG: Record<number, AuditCatalogEntry> = {
    1001: entry("auth.sign_in.succeeded", "info", "Sign-in", "{actor} signed in"),
    1002: entry("auth.sign_in.failed", "warning", "Failed sign-in", "{actor} failed to sign in", {statesOutcome: true}),
    1003: entry("auth.sign_out", "info", "Sign-out", "{actor} signed out"),
    1010: entry("auth.password.changed", "warning", "Password changed", "{actor} changed the password of {target}", {templateSelf: "{actor} changed their password", templateWithoutTarget: "{actor} changed a password"}),
    1011: entry("auth.password.reset_requested", "info", "Password reset requested", "{actor} requested a password reset"),
    1012: entry("auth.password.reset_completed", "warning", "Password reset", "The password of {target} was reset with a reset link"),
    1013: entry("auth.email.changed", "warning", "Email changed", "{actor} changed the email of {target}", {templateSelf: "{actor} changed their email"}),
    1020: entry("auth.two_factor.enabled", "info", "Two-factor enabled", "{actor} enabled two-factor authentication"),
    1021: entry("auth.two_factor.disabled", "warning", "Two-factor disabled", "{actor} disabled two-factor authentication"),
    1022: entry("auth.two_factor.backup_codes_generated", "info", "Backup codes generated", "{actor} generated two-factor backup codes"),
    1023: entry("auth.two_factor.backup_code_used", "warning", "Backup code used", "{actor} signed in with a two-factor backup code"),
    1024: entry("auth.two_factor.challenged", "info", "Second factor required", "{actor} passed the password step, second factor required"),
    1030: entry("auth.passkey.added", "info", "Passkey added", "{actor} added a passkey"),
    1031: entry("auth.passkey.revoked", "warning", "Passkey revoked", "{actor} revoked a passkey"),
    1040: entry("auth.session.revoked", "info", "Session revoked", "{actor} revoked a session of {target}", {templateSelf: "{actor} revoked one of their sessions", templateWithoutTarget: "{actor} revoked a session"}),
    1041: entry("auth.sessions.revoked_all", "warning", "Sessions revoked", "{actor} revoked the sessions of {target}", {templateSelf: "{actor} revoked their sessions", templateWithoutTarget: "{actor} revoked sessions"}),
    1050: entry("auth.account.linked", "info", "Sign-in method linked", "{actor} linked a sign-in method"),
    1051: entry("auth.account.unlinked", "warning", "Sign-in method unlinked", "{actor} unlinked the {target} sign-in method", {templateWithoutTarget: "{actor} unlinked a sign-in method"}),
    1060: entry("auth.api_key.created", "warning", "API key created", "{actor} created API key {target}"),
    1061: entry("auth.api_key.deleted", "warning", "API key deleted", "{actor} deleted API key {target}"),
    1070: entry("auth.api_key.rejected", "warning", "API key rejected", "An invalid API key was used {count} time{s}", {statesOutcome: true}),
    1080: entry("auth.action.denied_unauthenticated", "warning", "Action without a valid session", "{actor} was refused an action without a valid session", {statesOutcome: true}),

    2001: entry("user.created", "info", "User created", "{actor} created user {target}", {templateSelf: "{actor} signed up"}),
    2002: entry("user.updated", "info", "User updated", "{actor} updated user {target}", {templateSelf: "{actor} updated their profile", templateWithoutTarget: "{actor} updated a user"}),
    2003: entry("user.role_changed", "warning", "Role changed", "{actor} changed the role of {target}"),
    2004: entry("user.banned", "warning", "User banned", "{actor} banned {target}"),
    2005: entry("user.unbanned", "info", "User unbanned", "{actor} unbanned {target}"),
    2006: entry("user.deleted", "critical", "User deleted", "{actor} deleted user {target}"),
    2007: entry("user.impersonation_blocked", "critical", "Impersonation request blocked", "{actor} sent an impersonation request for {target}, blocked because Portabase has no impersonation", {statesOutcome: true, templateWithoutTarget: "{actor} sent an impersonation request, blocked because Portabase has no impersonation"}),

    3001: entry("organization.created", "info", "Organization created", "{actor} created organization {target}"),
    3002: entry("organization.updated", "info", "Organization updated", "{actor} updated organization {target}"),
    3003: entry("organization.deleted", "critical", "Organization deleted", "{actor} deleted organization {target}", {templateWithoutTarget: "{actor} deleted an organization"}),
    3010: entry("organization.member_added", "info", "Member added", "{actor} added {target} to an organization"),
    3011: entry("organization.member_removed", "warning", "Member removed", "{actor} removed {target} from an organization", {templateWithoutTarget: "{actor} removed a member from an organization"}),
    3012: entry("organization.member_role_changed", "warning", "Member role changed", "{actor} changed the organization role of {target}"),
    3013: entry("organization.invitation_sent", "info", "Invitation sent", "{actor} invited {target}", {templateWithoutTarget: "{actor} sent an organization invitation"}),
    3014: entry("organization.invitation_accepted", "info", "Invitation accepted", "{actor} accepted the invitation sent to {target}"),
    3015: entry("organization.ownership_transferred", "warning", "Ownership transferred", "{actor} took over the organizations owned by {target}"),

    4001: entry("project.created", "info", "Project created", "{actor} created project {target}"),
    4002: entry("project.updated", "info", "Project updated", "{actor} updated project {target}"),
    4003: entry("project.deleted", "warning", "Project deleted", "{actor} deleted project {target}"),

    5001: entry("database.discovered", "info", "Database registered", "{actor} registered database {target}"),
    5002: entry("database.updated", "info", "Database updated", "{actor} updated database {target}", {templateWithoutTarget: "{actor} updated a database configuration"}),
    5003: entry("database.deleted", "warning", "Database deleted", "{actor} deleted database {target}"),
    5004: entry("database.created", "info", "Database created", "{actor} created database {target}"),
    5010: entry("database.backup_policy_updated", "info", "Backup schedule changed", "{actor} changed the backup schedule of {target}"),
    5011: entry("database.retention_policy_updated", "warning", "Retention policy changed", "{actor} changed the retention policy of {target}"),
    5012: entry("storage_policy.created", "info", "Storage policy added", "{actor} added a storage policy to {target}"),
    5013: entry("storage_policy.updated", "info", "Storage policy updated", "{actor} updated a storage policy of {target}"),
    5014: entry("storage_policy.deleted", "warning", "Storage policy removed", "{actor} removed a storage policy from {target}"),
    5015: entry("alert_policy.created", "info", "Alert policy added", "{actor} added an alert policy to {target}"),
    5016: entry("alert_policy.updated", "info", "Alert policy updated", "{actor} updated an alert policy of {target}"),
    5017: entry("alert_policy.deleted", "warning", "Alert policy removed", "{actor} removed an alert policy from {target}"),
    5020: entry("database.encryption_changed", "warning", "Encryption changed", "{actor} changed the encryption of {target}"),
    5021: entry("database.backup_pause_changed", "info", "Backup schedule paused or resumed", "{actor} paused or resumed the backup schedule of {target}"),

    6001: entry("backup.requested", "info", "Backup requested", "{actor} started a backup of {target}"),
    6002: entry("backup.deleted", "warning", "Backup deleted", "{actor} deleted backup {target}"),
    6003: entry("backup.download_issued", "warning", "Backup downloaded", "{actor} downloaded backup {target}"),
    6004: entry("backup.imported", "info", "Backup imported", "{actor} imported a backup into {target}", {templateWithoutTarget: "{actor} imported a backup"}),
    6005: entry("backup.storage_copy_deleted", "warning", "Stored backup copy deleted", "{actor} deleted a stored copy of backup {target}"),
    6010: entry("backup.purged_by_retention", "info", "Backups removed by retention", "{actor} removed {count} backup{s} of {target} by retention"),
    6101: entry("restore.requested", "warning", "Restore requested", "{actor} started a restore of {target}"),
    6102: entry("restore.succeeded", "info", "Restore succeeded", "Restore of {target} succeeded"),
    6103: entry("restore.failed", "critical", "Restore failed", "Restore of {target} failed", {statesOutcome: true}),
    6104: entry("restore.rerun", "warning", "Restore rerun", "{actor} reran restore {target}"),
    6105: entry("restore.deleted", "info", "Restore deleted", "{actor} deleted restore {target}"),

    7001: entry("agent.created", "info", "Agent created", "{actor} created agent {target}"),
    7002: entry("agent.updated", "info", "Agent updated", "{actor} updated agent {target}"),
    7003: entry("agent.deleted", "warning", "Agent deleted", "{actor} deleted agent {target}"),
    7004: entry("agent.key_regenerated", "warning", "Agent key regenerated", "{actor} regenerated the key of agent {target}"),
    7005: entry("agent.organizations_changed", "info", "Agent organizations changed", "{actor} changed the organizations of agent {target}"),
    7006: entry("agent.key_viewed", "warning", "Agent key viewed", "{actor} viewed the key of agent {target}"),
    7007: entry("agent.owner_changed", "warning", "Agent owner changed", "{actor} changed the owner of agent {target}"),
    7010: entry("agent.version_changed", "info", "Agent version changed", "Agent {target} now runs another version"),
    7101: entry("key.master_downloaded", "critical", "Master key downloaded", "{actor} downloaded the master key"),
    7102: entry("key.backup_root_downloaded", "critical", "Backup root key downloaded", "{actor} downloaded the backup root key"),
    7103: entry("key.legacy_master_downloaded", "critical", "Legacy master key downloaded", "{actor} downloaded the legacy master key"),
    7104: entry("key.database_backup_downloaded", "warning", "Database backup key downloaded", "{actor} downloaded the backup key of {target}"),
    7110: entry("key.rotation_requested", "critical", "Master key rotation requested", "{actor} requested a master key rotation"),
    7111: entry("key.rotation_cancelled", "warning", "Master key rotation cancelled", "{actor} cancelled the master key rotation"),
    7112: entry("key.rotation_completed", "critical", "Master key rotated", "{actor} rotated the master key"),

    8001: entry("notification_channel.created", "info", "Notification channel created", "{actor} created notification channel {target}"),
    8002: entry("notification_channel.updated", "info", "Notification channel updated", "{actor} updated notification channel {target}"),
    8003: entry("notification_channel.deleted", "warning", "Notification channel deleted", "{actor} deleted notification channel {target}"),
    8004: entry("channel.tested", "info", "Channel tested", "{actor} tested channel {target}", {templateWithoutTarget: "{actor} tested a channel"}),
    8005: entry("channel.organizations_changed", "info", "Channel organizations changed", "{actor} changed the organizations of channel {target}"),
    8101: entry("storage_channel.created", "info", "Storage channel created", "{actor} created storage channel {target}"),
    8102: entry("storage_channel.updated", "info", "Storage channel updated", "{actor} updated storage channel {target}"),
    8103: entry("storage_channel.deleted", "warning", "Storage channel deleted", "{actor} deleted storage channel {target}"),
    8105: entry("storage_channel.token_refreshed", "info", "Storage token refreshed", "{actor} refreshed the token of storage channel {target}", {templateWithoutTarget: "{actor} refreshed a storage channel token"}),
    8501: notification("notification.delivered", "info", "Notification sent", "Notification sent through {target}"),
    8502: notification("notification.failed", "warning", "Notification failed", "Notification through {target} failed", {statesOutcome: true}),

    9001: entry("settings.email_updated", "warning", "Email settings changed", "{actor} changed the email settings"),
    9002: entry("settings.email_test_sent", "info", "Test email sent", "{actor} sent a test email"),
    9003: entry("settings.notification_default_changed", "info", "Default notification channel changed", "{actor} changed the default notification channel"),
    9004: entry("settings.storage_default_changed", "info", "Default storage channel changed", "{actor} changed the default storage channel"),
    9005: entry("settings.audit_changed", "critical", "Audit settings changed", "{actor} changed the audit settings"),
    9010: entry("onboarding.completed", "info", "Onboarding completed", "{actor} completed the onboarding"),
    9011: entry("instance.migration_run", "warning", "Migration run", "{actor} ran a migration"),
    9012: entry("onboarding.settings_applied", "info", "Onboarding settings applied", "{actor} applied the onboarding settings"),
    9020: entry("instance.started", "info", "Dashboard started", "{actor} started the dashboard"),
    9801: entry("audit.day_sealed", "info", "Audit day sealed", "Audit day {target} sealed"),
    9802: entry("audit.archive_failed", "warning", "Audit archive upload failed", "Upload of audit day {target} failed", {statesOutcome: true}),
    9803: entry("audit.integrity_mismatch", "critical", "Audit integrity mismatch", "Audit day {target} no longer matches its seal", {statesOutcome: true}),
    9804: entry("audit.purged", "info", "Expired audit events deleted", "{count} expired audit event{s} deleted"),
    9805: entry("audit.exported", "warning", "Audit events exported", "{actor} exported {count} audit event{s}"),
    9806: entry("audit.attempt_interrupted", "warning", "Action interrupted", "An action of {actor} ended without a result", {statesOutcome: true}),
    9807: entry("audit.verified", "info", "Audit seals verified", "{actor} verified {count} sealed day{s}"),
};

export const AUDIT_CATEGORY_RANGES: Record<AuditCategory, [number, number]> = {
    auth: [1000, 1999],
    users: [2000, 2999],
    organizations: [3000, 3999],
    projects: [4000, 4999],
    databases: [5000, 5999],
    backups: [6000, 6999],
    agents: [7000, 7999],
    channels: [8000, 8999],
    instance: [9000, 9999],
};

const CATEGORY_BY_DIGIT: AuditCategory[] = ["auth", "users", "organizations", "projects", "databases", "backups", "agents", "channels", "instance"];

export function auditCategory(code: number): AuditCategory {
    return CATEGORY_BY_DIGIT[Math.floor(code / 1000) - 1];
}

export const NOTIFICATION_CODES = [8501, 8502] as const;

export function isAlertable(code: number): boolean {
    return code < 8500 || code > 8599;
}

export function auditDocUrl(code: number): string {
    return `https://portabase.io/docs/dashboard/audit-logs/events#${code}`;
}
