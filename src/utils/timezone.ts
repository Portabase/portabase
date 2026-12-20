export function isValidTimeZone(zone: unknown): zone is string {
    if (typeof zone !== "string" || zone.length === 0 || zone.length > 64) return false;
    try {
        new Intl.DateTimeFormat("en-US", {timeZone: zone});
        return true;
    } catch {
        return false;
    }
}
