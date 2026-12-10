export type AuditTemplateValues = {
    actor?: string | null;
    target?: string | null;
    count?: number | null;
};

export function renderAuditTemplate(template: string, values: AuditTemplateValues): string {
    return template.replace(/\{(actor|target|count)\}/g, (_, name: keyof AuditTemplateValues) => {
        const value = values[name];
        return value === null || value === undefined || value === "" ? "—" : String(value);
    });
}
