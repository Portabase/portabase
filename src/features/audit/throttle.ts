const windows = new Map<string, {until: number; skipped: number}>();

export function allowOncePer(key: string, windowMs: number): {allowed: boolean; skipped: number} {
    const now = Date.now();
    const current = windows.get(key);
    if (current && now < current.until) {
        current.skipped += 1;
        return {allowed: false, skipped: current.skipped};
    }
    if (windows.size > 1000) {
        for (const [storedKey, stored] of windows) if (stored.until <= now) windows.delete(storedKey);
    }
    windows.set(key, {until: now + windowMs, skipped: 0});
    return {allowed: true, skipped: current?.skipped ?? 0};
}
