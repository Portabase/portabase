export type LogStreamAction = "stream" | "stop" | "drop";

export function nextLogStreamAction({pitr, hasRow, methodConflict, agentOk}: {
    pitr: boolean;
    hasRow: boolean;
    methodConflict: boolean;
    agentOk: boolean;
}): LogStreamAction | undefined {
    if (!agentOk) return undefined;
    if (pitr) return methodConflict ? "stop" : "stream";
    return hasRow ? "drop" : undefined;
}
