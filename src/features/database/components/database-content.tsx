"use client";
import {pollInterval} from "@/features/database/utils/poll-interval";
import {DatabaseBackupActionsModal} from "@/features/database/components/backup-actions-modal";
import {DatabaseTabs, isBackupOnly} from "@/features/database/components/database-tabs";
import {DatabaseWith} from "@/db/schema/07_database";
import {MemberWithUser} from "@/db/schema/03_organization";
import {useBackupModal} from "@/features/database/components/backup-modal-context";
import {DatabaseKpi} from "@/features/database/components/database-kpi";
import {useQuery} from "@tanstack/react-query";
import {getDatabaseDataAction} from "@/features/database/actions/backup-get-data.action";
import {getPitrStatusAction} from "@/features/database/actions/pitr-status.action";
import {
    PageContent,
    PageDescription,
    PageTitle,
} from "@/features/layout/components/page";
import {capitalizeFirstLetter} from "@/utils/text";
import {RetentionPolicySheet} from "@/features/database/components/retention-policy-sheet";
import {CronButton} from "@/features/database/components/cron-button";
import {ChannelPoliciesModal} from "@/features/database/components/channels-policy-modal";
import {AlertCircleIcon, HardDrive, Megaphone} from "lucide-react";
import {ImportModal} from "@/features/database/components/import-modal";
import {BackupButton} from "@/features/database/components/backup-button";
import {HealthModal} from "@/features/database/components/health-modal";
import {Badge} from "@/components/ui/badge";
import {LogsModal} from "@/features/logs/components/logs-modal";
import {InfoTooltip} from "@/features/stats/components/info-tooltip";
import {isEncryptable, METHOD_DESCRIPTIONS, METHOD_LABELS, supportsPointInTime} from "@/features/database/utils/backup-method";
import {Alert, AlertDescription, AlertTitle} from "@/components/ui/alert";
import {agentSupportsPhysical, MIN_PHYSICAL_AGENT_VERSION} from "@/features/agents/utils/version";
import {EncryptionToggleButton} from "@/features/database/components/encryption-switch";
import {DownloadBackupKeyButton} from "@/features/database/components/download-backup-key-button";
import {type EncryptionLevel, inheritedChannelNames, resolveBackupCron} from "@/features/database/utils/policy-resolution";
import {BackupPauseButton} from "@/features/database/components/backup-pause-button";
import {PitrCard} from "@/features/database/components/pitr-card";
import type {PitrStatus} from "@/features/database/services/log-archive.service";
import type {PostgresqlClusterOptions} from "@/features/database/schemas/database-config.schema";

export type DatabaseContentProps = {
    isAlreadyRestore: boolean;
    database: DatabaseWith;
    activeMember: MemberWithUser;
    totalBackups: number;
    availableBackups: number;
    successRate: number | null;
    organizationId: string;
    activeOrganizationChannels: any[];
    activeOrganizationStorageChannels: any[];
    encryptionEnforcedBy: EncryptionLevel | null;
    pitr: PitrStatus | null;
};

const PITR_STATUS_REFRESH_MS = 15_000;

export const DatabaseContent = (props: DatabaseContentProps) => {
    const {} = useBackupModal();

    const {data} = useQuery({
        queryKey: ["database-data", props.database.id],
        queryFn: async () => {
            const result = await getDatabaseDataAction({
                databaseId: props.database.id,
            });
            return result?.data;
        },
        initialData: {
            // @ts-ignore
            database: {
                ...props.database,
                project: props.database.project
                    ? {...props.database.project, storagePolicies: props.database.project.storagePolicies ?? [], alertPolicies: props.database.project.alertPolicies ?? []}
                    : null,
            },
            activeOrganizationChannels: props.activeOrganizationChannels,
            activeOrganizationStorageChannels:
            props.activeOrganizationStorageChannels,
            stats: {
                totalBackups: props.totalBackups,
                availableBackups: props.availableBackups,
                successRate: props.successRate,
            },
            isAlreadyRestore: props.isAlreadyRestore,
            isAlreadyBackup: false,
        },
        staleTime: 0,
        gcTime: 0,
        refetchInterval: (query) => pollInterval(Boolean(query.state.data?.isAlreadyBackup || query.state.data?.isAlreadyRestore)),
    });

    const {data: pitr} = useQuery({
        queryKey: ["pitr-status", props.database.id],
        queryFn: async () => (await getPitrStatusAction({databaseId: props.database.id}))?.data ?? null,
        initialData: props.pitr,
        staleTime: 0,
        gcTime: 0,
        refetchInterval: PITR_STATUS_REFRESH_MS,
        enabled: supportsPointInTime(props.database),
    });

    const database = data?.database ?? props.database;
    const activeOrganizationChannels =
        data?.activeOrganizationChannels ?? props.activeOrganizationChannels;
    const activeOrganizationStorageChannels =
        data?.activeOrganizationStorageChannels ??
        props.activeOrganizationStorageChannels;
    const stats = data?.stats ?? {
        totalBackups: props.totalBackups,
        availableBackups: props.availableBackups,
        successRate: props.successRate,
    };

    const isAlreadyRestore = data?.isAlreadyRestore ?? props.isAlreadyRestore;
    const isAlreadyBackup = data?.isAlreadyBackup ?? false;

    const isMember = props.activeMember.role === "member";

    return (
        <>
            <div className="justify-between gap-2 sm:flex">
                <PageTitle className="flex flex-col md:flex-row md:flex-wrap items-center justify-between w-full ">
                    <div className="flex min-w-full md:min-w-fit justify-between gap-2 items-center ">
                        {capitalizeFirstLetter(database.name)}
                        <div className="flex flex-wrap items-center justify-center gap-2">
                            <Badge variant="outline" className="bg-orange-400/10 border-orange-600/50 text-orange-600">
                                {database.dbms}
                            </Badge>
                            {(database.dbms === "files" || database.backupEngine === "physical") && (
                                <>
                                    <Badge variant="outline">
                                        {METHOD_LABELS[database.backupEngine]}
                                    </Badge>
                                    <InfoTooltip
                                        content={`${METHOD_DESCRIPTIONS[database.backupEngine]} Set at creation.`}
                                    />
                                </>
                            )}
                            {database.backupEngine === "physical" && database.agent?.version && !agentSupportsPhysical(database.agent.version) && (
                                <Badge variant="outline" className="border-red-600/50 bg-red-400/10 text-red-600">
                                    Agent too old (needs {MIN_PHYSICAL_AGENT_VERSION} or later)
                                </Badge>
                            )}
                            {database.backupPaused && (
                                <Badge variant="outline" className="border-amber-600/50 bg-amber-400/10 text-amber-600">
                                    Backups paused
                                </Badge>
                            )}
                        </div>
                    </div>
                    {!isMember && (
                        <div className="flex flex-wrap items-center gap-2 md:justify-between w-full md:w-auto md:grow">
                            <div className="flex flex-wrap items-center gap-2">
                                <RetentionPolicySheet
                                    scope={{type: "database", id: database.id}}
                                    retentionPolicy={database.retentionPolicy ?? null}
                                    hasBackupPolicy={database.backupPolicy !== null}
                                    queryKey={["database-data", database.id]}
                                />
                                <CronButton
                                    scope={{type: "database", id: database.id}}
                                    currentCron={database.backupPolicy}
                                    queryKey={["database-data", database.id]}
                                    fullBackup={database.backupEngine === "physical"
                                        ? {
                                            databaseId: database.id,
                                            currentCron: database.fullBackupCron,
                                            fullEveryDays: database.config
                                                ? Number((database.config.options as {full_every_days?: unknown} | undefined)?.full_every_days) || 7
                                                : null,
                                        }
                                        : undefined}
                                />
                                {(database.backupPaused || resolveBackupCron(database)) && (
                                    <BackupPauseButton databaseId={database.id} paused={database.backupPaused} iconOnly/>
                                )}
                                <ChannelPoliciesModal
                                    scope={{type: "database", id: database.id}}
                                    alertPolicies={database.alertPolicies ?? []}
                                    kind={"notification"}
                                    icon={<Megaphone/>}
                                    channels={activeOrganizationChannels}
                                    organizationId={props.organizationId}
                                    queryKey={["database-data", database.id]}
                                    isBackupOnly={isBackupOnly(database)}
                                    inheritedChannelNames={inheritedChannelNames(
                                        database.alertPolicies ?? [],
                                        (database.project?.alertPolicies ?? []).map((policy) => ({channelId: policy.notificationChannelId, enabled: policy.enabled})),
                                        activeOrganizationChannels,
                                    )}
                                />
                                <ChannelPoliciesModal
                                    scope={{type: "database", id: database.id}}
                                    storagePolicies={database.storagePolicies ?? []}
                                    icon={<HardDrive/>}
                                    kind={"storage"}
                                    channels={activeOrganizationStorageChannels}
                                    organizationId={props.organizationId}
                                    queryKey={["database-data", database.id]}
                                    inheritedChannelNames={inheritedChannelNames(
                                        database.storagePolicies ?? [],
                                        (database.project?.storagePolicies ?? []).map((policy) => ({channelId: policy.storageChannelId, enabled: policy.enabled})),
                                        activeOrganizationStorageChannels,
                                    )}
                                />
                                {isEncryptable(database.backupEngine) && (
                                    <>
                                        <EncryptionToggleButton
                                            scope={{type: "database", id: database.id}}
                                            enabled={database.encryption}
                                            enforcedBy={props.encryptionEnforcedBy}
                                            queryKey={["database-data", database.id]}
                                        />
                                        <DownloadBackupKeyButton databaseId={database.id}/>
                                    </>
                                )}
                                {/* A physical backup only restores as part of its chain: nothing to import. */}
                                {database.dbms !== "docker-volume" && database.dbms !== "files" && database.backupEngine !== "physical" && (
                                    <ImportModal database={database}/>
                                )}
                                <HealthModal databaseId={database.id}/>
                                <InfoTooltip
                                    content={
                                        "Leave a policy unset to inherit the project's default; configure it here to override it for this database."
                                    }
                                />
                            </div>


                            <div className="flex w-full md:w-auto items-center gap-2">
                                <BackupButton
                                    disable={isAlreadyBackup || !database.lastContact || !!database.methodConflict}
                                    databaseId={database.id}
                                    engine={database.backupEngine}
                                />
                            </div>
                        </div>
                    )}
                </PageTitle>
            </div>

            {database.methodConflict && (
                <Alert variant="destructive" className="mt-4 mb-2.5">
                    <AlertCircleIcon/>
                    <AlertTitle>Backups suspended</AlertTitle>
                    <AlertDescription>
                        databases.json announces &quot;{database.methodConflict}&quot;, this source uses{" "}
                        {METHOD_LABELS[database.backupEngine]}. Fix the file, or create a new source to change method.
                    </AlertDescription>
                </Alert>
            )}

            {database.description && (
                <PageDescription className="mt-5 sm:mt-0">
                    {database.description}
                </PageDescription>
            )}

            <PageContent className="flex flex-col w-full h-full">
                <DatabaseKpi
                    successRate={stats.successRate}
                    database={database}
                    availableBackups={stats.availableBackups}
                    totalBackups={stats.totalBackups}
                />
                {pitr && <PitrCard databaseId={database.id} status={pitr} canRestore={!isMember}
                    pitrEnabled={database.config ? (database.config.options as PostgresqlClusterOptions | undefined)?.pitr === true : true}/>}
                <LogsModal/>
                <DatabaseBackupActionsModal dbms={database.dbms} pitr={pitr}/>
                <DatabaseTabs
                    activeMember={props.activeMember}
                    database={database}
                    isAlreadyRestore={isAlreadyRestore}
                />
            </PageContent>
        </>
    );
};
