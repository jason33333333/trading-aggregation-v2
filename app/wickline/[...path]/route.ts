import { getCloudflareContext } from "@opennextjs/cloudflare";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ path: string[] }> };

async function serveWicklineAsset(request: Request, context: RouteContext) {
  const { path } = await context.params;
  if (!Array.isArray(path) || path.length === 0 || path.some((part) => !/^[A-Za-z0-9._-]+$/.test(part) || part === "." || part === "..")) {
    return new Response("Not found", { status: 404 });
  }

  const { env } = await getCloudflareContext({ async: true });
  const assets = (env as unknown as {
    ASSETS?: { fetch(input: Request): Promise<Response> };
  }).ASSETS;

  if (!assets) {
    console.error("[wickline-assets] Cloudflare ASSETS binding is unavailable");
    return new Response("Chart assets are temporarily unavailable", {
      status: 503,
      headers: { "Cache-Control": "no-store" },
    });
  }

  // Use a dedicated hostname as documented for the ASSETS binding. Only the
  // pathname is used for matching, and the browser query (embed=1) is retained
  // only on the outer response URL so Wickline can still read location.search.
  const assetUrl = new URL(`https://assets.local/wickline/${path.join("/")}`);
  const assetRequest = new Request(assetUrl, {
    method: request.method,
    headers: request.headers,
  });
  const response = await assets.fetch(assetRequest);
  const responseHeaders = new Headers(response.headers);
  responseHeaders.set("X-Wickline-Asset-Route", "worker-assets-binding");

  if (!response.ok) {
    console.error("[wickline-assets] asset lookup failed", {
      path: assetUrl.pathname,
      status: response.status,
    });
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: responseHeaders,
  });
}

export async function GET(request: Request, context: RouteContext) {
  return serveWicklineAsset(request, context);
}

export async function HEAD(request: Request, context: RouteContext) {
  return serveWicklineAsset(request, context);
}
