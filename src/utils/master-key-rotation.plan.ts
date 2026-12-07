export type RotationState = {
    flag: boolean;
    next: boolean;
    legacy: boolean;
    legacyAgents: {id: string; name: string}[];
};

export function rotationStep(state: RotationState): "idle" | "blocked" | "rotate" {
    if (!state.flag && !state.next) return "idle";
    if (!state.next && state.legacyAgents.length > 0) return "blocked";
    return "rotate";
}

export type MasterKeyRotationState = {
    requested: boolean;
    hasLegacyKey: boolean;
    legacyAgents: {id: string; name: string}[];
};
