import { type Agent } from "@/db/schema/08_agent"
import { type HealthcheckLog } from "@/db/schema/15_healthcheck-log"
import { type NotificationLogWithRelations } from "@/db/services/notification-log"
import type { BackupCountsResult, EvolutionRow } from "@/features/stats/queries/backup.queries"
import type { StorageTreemapRow } from "@/features/stats/queries/storage.queries"
import type { DatabaseUsage } from "@/features/stats/utils/database-usage"
import type { OrganizationRole } from "@/lib/acl/role"

export type KpiAvailability = {
  total: number
  upCount: number
  availabilityPct: number
}

export type AgentWithChecks = Pick<Agent, "id" | "name" | "lastContact" | "organizationId"> & {
  recentChecks: Pick<HealthcheckLog, "date" | "status">[]
}

export type AgentLinkAccess = {
  isInstanceAdmin: boolean
  activeOrganizationId: string | null
  canManageOrgAgents: boolean
}

export type DashboardViewer = {
  activeOrganizationId: string | null
  roles: Record<string, OrganizationRole> | null
}

export type DashboardData = {
  alerts24h: number
  totalNotifications24h: number
  dbStats: KpiAvailability
  agentStats: KpiAvailability
  organizationCount: number
  projectsCount?: number
  restorationsCount?: number
  backupCounts: BackupCountsResult
  evolution: EvolutionRow[]
  storageTreemap: StorageTreemapRow[]
  databaseUsage: DatabaseUsage
  recentAlerts: NotificationLogWithRelations[]
  agents: AgentWithChecks[]
}
