import {NextResponse} from "next/server";
import {authorizeLocalStorage} from "@/lib/local-storage/agent-auth";

export async function GET(request: Request) {
    const internal = await authorizeLocalStorage(
        request.headers.get("authorization"),
        request.headers.get("x-original-uri") ?? "",
        request.headers.get("x-original-destination"),
    );
    if (!internal) return new NextResponse(null, {status: 401});
    return new NextResponse(null, {status: 200, headers: {"X-Storage-Authorization": internal}});
}
