export class RemoteRefusal extends Error {
    constructor(service: string, status: number | string, readonly answer: string, hint?: string) {
        super(`${service} error: ${status}${hint ? ` (${hint})` : ""}`);
    }
}

export function withoutRemoteAnswer(output: string): string {
    const statuses = [...output.matchAll(/\b([45]\d\d) [A-Z][A-Za-z-]+|StatusCode: (\d{3})/g)];
    const last = statuses.at(-1);
    return last ? `The server answered ${last[1] ?? last[2]}` : output;
}

type SdkError = {message?: string; code?: unknown; status?: unknown; statusCode?: unknown};

export function storageFailure(error: SdkError): string | undefined {
    const status = [error.statusCode, error.status, error.code].find((value) => typeof value === "number");
    const code = typeof error.code === "string" && /^\w{1,64}$/.test(error.code) ? error.code : undefined;
    if (status === undefined) return error.message;
    return `The server answered ${status}${code ? ` (${code})` : ""}`;
}
