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

const bursts = new Map<string, {signature: string; repeated: number}>();

export const inBurst = (key: string): boolean => bursts.has(key);

export function joinBurst(key: string, signature: string): boolean {
    const burst = bursts.get(key);
    if (burst?.signature !== signature) return false;
    burst.repeated += 1;
    return true;
}

export function openBurst(key: string, signature: string, windowMs: number, onClose: (repeated: number) => void): void {
    if (bursts.has(key)) return;
    const burst = {signature, repeated: 0};
    bursts.set(key, burst);
    setTimeout(() => {
        bursts.delete(key);
        if (burst.repeated > 0) onClose(burst.repeated);
    }, windowMs).unref();
}
