import { NextRequest, NextResponse } from "next/server";
import { loggingMiddleware } from "@/middleware/loggingMiddleware";
import { errorHandler } from "@/middleware/errorHandler";
import { auth } from "@/lib/auth/auth";
import { headers } from "next/headers";
import { env } from "@/env.mjs";
import { User } from "@/db/schema/02_user";
import { authorizeLocalStorage } from "@/lib/local-storage/agent-auth";

export async function proxy(request: NextRequest) {
  const url = request.nextUrl.clone();
  const redirectUrl = encodeURIComponent(request.nextUrl.pathname);

  if (url.pathname.startsWith("/storage/")) {
    const internal = await authorizeLocalStorage(
      request.headers.get("authorization"),
      `${url.pathname}${url.search}`,
    );
    if (!internal) {
      return new NextResponse(null, {
        status: 401,
        headers: { "WWW-Authenticate": 'Basic realm="portabase"' },
      });
    }
    const forwarded = new Headers(request.headers);
    forwarded.set("authorization", internal);
    return NextResponse.next({ request: { headers: forwarded } });
  }

  if (url.pathname === "/api/agent/storage-auth") {
    return NextResponse.next();
  }

  if (url.pathname.startsWith("/dashboard")) {
    const session = await auth.api.getSession({
      headers: await headers(),
    });
    if (!session) {
      return NextResponse.redirect(
        new URL(`/login?redirect=${redirectUrl}`, request.url),
      );
    }
    const user = session.user as User;

    if (user.banned) {
      await auth.api.signOut({ headers: await headers() });
      return NextResponse.redirect(new URL("/login?error=banned", request.url));
    }
    if (user.role === "pending") {
      await auth.api.signOut({ headers: await headers() });
      return NextResponse.redirect(
        new URL(`/login?error=pending?redirect=${redirectUrl}`, request.url),
      );
    }
    if (url.pathname === "/dashboard") {
      return NextResponse.redirect(new URL(`/dashboard/home`, request.url));
    }
    return NextResponse.next();
  }

  if (url.pathname.startsWith("/api/auth")) {
    return NextResponse.next();
  }

  if (url.pathname.startsWith("/api")) {
    if (url.pathname.startsWith("/api/v1")) {
      const apiEnabled = env.API_ENABLED;
      if (!apiEnabled) {
        return new NextResponse(
          JSON.stringify({
            message: "This API route does not exist.",
            status: 404,
          }),
          { status: 404, headers: { "Content-Type": "application/json" } },
        );
      }
      const openapiEnabled = env.OPENAPI_ENABLED;
      if (
        !openapiEnabled &&
        (url.pathname.startsWith("/api/v1/docs") ||
          url.pathname.startsWith("/api/v1/openapi"))
      ) {
        return new NextResponse(
          JSON.stringify({
            message: "This API route does not exist.",
            status: 404,
          }),
          { status: 404, headers: { "Content-Type": "application/json" } },
        );
      }
    }

    const routeExists = checkRouteExists(url.pathname);
    if (!routeExists) {
      return new NextResponse(
        JSON.stringify({
          message: "This API route does not exist.",
          status: 404,
        }),
        {
          status: 404,
          headers: { "Content-Type": "application/json" },
        },
      );
    }
  }
  try {
    loggingMiddleware(request);
  } catch (err) {
    errorHandler(err);
  }
}

function checkRouteExists(pathname: string) {
  const routePatterns = [
    /^\/api\/agent\/[^/]+\/status\/?$/,
    /^\/api\/agent\/[^/]+\/backup\/?$/,
    /^\/api\/agent\/[^/]+\/backup\/upload\/init\/?$/,
    /^\/api\/agent\/[^/]+\/backup\/upload\/status\/?$/,
    /^\/api\/agent\/[^/]+\/restore\/?$/,
    /^\/api\/agent\/storage-auth\/?$/,
    /^\/api\/files\/images\/[^/]+\/?$/,
    /^\/api\/files\/backups\/?$/,
    /^\/api\/tus\/hooks\/?$/,
    /^\/api\/events\/?$/,
    /^\/api\/config\/?$/,
    /^\/api\/audit\/export\/?$/,
    /^\/api\/health\/?$/,
    /^\/api\/google\/drive\/callback\/?$/,
    /^\/api\/avatar\/?$/,
    // v1 external API
    /^\/api\/v1\/mcp\/?$/,
    /^\/api\/v1\/docs\/?$/,
    /^\/api\/v1\/openapi\/?$/,
    /^\/api\/v1\/agents\/?$/,
    /^\/api\/v1\/audit-events\/?$/,
    /^\/api\/v1\/agents\/[^/]+\/?$/,
    /^\/api\/v1\/agents\/[^/]+\/key\/?$/,
    /^\/api\/v1\/databases\/?$/,
    /^\/api\/v1\/databases\/[^/]+\/?$/,
    /^\/api\/v1\/databases\/[^/]+\/backup\/?$/,
    /^\/api\/v1\/databases\/[^/]+\/backup\/[^/]+\/?$/,
    /^\/api\/v1\/databases\/[^/]+\/backup\/[^/]+\/logs\/?$/,
    /^\/api\/v1\/databases\/[^/]+\/backup\/[^/]+\/download\/?$/,
    /^\/api\/v1\/databases\/[^/]+\/restore\/?$/,
    /^\/api\/v1\/databases\/[^/]+\/restore\/[^/]+\/?$/,
    /^\/api\/v1\/databases\/[^/]+\/restore\/[^/]+\/rerun\/?$/,
    /^\/api\/v1\/databases\/[^/]+\/restore\/[^/]+\/logs\/?$/,
    /^\/api\/v1\/databases\/[^/]+\/status\/?$/,
    /^\/api\/v1\/databases\/[^/]+\/backup-policy\/?$/,
    /^\/api\/v1\/databases\/[^/]+\/full-backup-policy\/?$/,
    /^\/api\/v1\/databases\/[^/]+\/retention-policy\/?$/,
    /^\/api\/v1\/organizations\/?$/,
    /^\/api\/v1\/organizations\/[^/]+\/?$/,
    /^\/api\/v1\/organizations\/[^/]+\/projects\/?$/,
    /^\/api\/v1\/organizations\/[^/]+\/agents\/?$/,
    /^\/api\/v1\/organizations\/[^/]+\/agents\/[^/]+\/?$/,
    /^\/api\/v1\/projects\/[^/]+\/?$/,
    /^\/api\/v1\/projects\/[^/]+\/backup-policy\/?$/,
    /^\/api\/v1\/projects\/[^/]+\/retention-policy\/?$/,
    /^\/api\/v1\/(databases|projects)\/[^/]+\/(storage|alert)-policy\/?$/,
    /^\/api\/v1\/(storage|notification)-channels\/?$/,
    /^\/api\/v1\/(storage|notification)-channels\/[^/]+\/?$/,
    /^\/api\/v1\/(storage|notification)-channels\/[^/]+\/(test|organizations)\/?$/,
    /^\/api\/v1\/organizations\/[^/]+\/(storage|notification)-channels\/?$/,
    /^\/api\/v1\/organizations\/[^/]+\/(storage|notification)-channels\/[^/]+\/?$/,
    /^\/api\/v1\/organizations\/[^/]+\/(storage|notification)-channels\/[^/]+\/test\/?$/,
  ];
  return routePatterns.some((pattern) => pattern.test(pathname));
}

export const config = {
  matcher: ["/api/:path*", "/dashboard/:path*", "/dashboard", "/storage/:path*"],
};
