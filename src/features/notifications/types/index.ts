export type ProviderKind = 'slack' | 'smtp' | 'discord' | 'telegram' | 'gotify' | 'ntfy' | 'webhook' | 'nextcloud' | 'teams' | 'pushover' | 'apprise' | 'healthchecks';

export interface DispatchResult {
    success: boolean;
    channelId?: string;
    provider: ProviderKind | null;
    message?: string;
    error?: string;
    response?: any;
}

export interface EventPayload {
    title: string;
    message: string;
    level: 'critical' | 'warning' | 'info';
    timestamp?: Date;
    event?: EventKind | "audit_alert"
    data?: Record<string, any>;
}

export type EventKind = ("error_backup" | "error_restore" | "success_restore" | "success_backup" | "weekly_report" | "error_health_agent" | "error_health_database" | "error_backup_missing" | "success_backup_recovered")
