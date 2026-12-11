import {AUDIT_CATALOG, AUDIT_CATEGORY_RANGES, auditCategory, type AuditCategory} from "@/features/audit/catalog";

const LABELS: Record<"en" | "fr", Record<AuditCategory, string> & {severity: string; retention: string; template: string}> = {
    en: {
        auth: "Authentication, sessions and API keys", users: "Users", organizations: "Organizations and members", projects: "Projects",
        databases: "Databases and policies", backups: "Backups and restores", agents: "Agents and keys", channels: "Channels and notification deliveries",
        instance: "Instance settings and the journal itself", severity: "Severity", retention: "Retention class", template: "Summary shown in the dashboard",
    },
    fr: {
        auth: "Authentification, sessions et clés d'API", users: "Utilisateurs", organizations: "Organisations et membres", projects: "Projets",
        databases: "Bases de données et politiques", backups: "Sauvegardes et restaurations", agents: "Agents et clés", channels: "Canaux et envois de notifications",
        instance: "Paramètres de l'instance et journal", severity: "Sévérité", retention: "Classe de rétention", template: "Résumé affiché dans le dashboard",
    },
};

const lang = process.argv.includes("--lang=fr") ? "fr" : "en";
const labels = LABELS[lang];
const lines: string[] = [];
for (const category of Object.keys(AUDIT_CATEGORY_RANGES) as AuditCategory[]) {
    const [from] = AUDIT_CATEGORY_RANGES[category];
    lines.push(`## ${labels[category]} (${from / 1000}xxx)`, "");
    for (const [code, entry] of Object.entries(AUDIT_CATALOG).filter(([code]) => auditCategory(Number(code)) === category)) {
        lines.push(`### ${code}`, "", `**${entry.title}** · \`${entry.key}\``, "");
        lines.push(`- ${labels.severity}: \`${entry.severity}\``, `- ${labels.retention}: \`${entry.retention}\``, `- ${labels.template}: ${entry.template.replace(/\{s\}/g, "(s)").replace(/\{(\w+)\}/g, "`{$1}`")}`, "");
    }
}
process.stdout.write(lines.join("\n"));
