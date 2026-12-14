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

  const assetUrl = new URL(request.url);
  assetUrl.pathname = `/wickline/${path.join("/")}`;
  // Query parameters belong to the browser document (for example embed=1),
  // not to the static asset lookup key. Keep them on the outer request URL,
  // but remove them from the internal ASSETS binding lookup to avoid a
  // query-sensitive static asset miss.
  assetUrl.search = "";
  assetUrl.hash = "";
  const assetRequest = new Request(assetUrl.toString(), {
    method: request.method,
    headers: request.headers,
  });
  const response = await assets.fetch(assetRequest);

  if (!response.ok) {
    console.error("[wickline-assets] asset lookup failed", {
      path: assetUrl.pathname,
      status: response.status,
    });
  }

  return response;
}

export async function GET(request: Request, context: RouteContext) {
  return serveWicklineAsset(request, context);
}

export async function HEAD(request: Request, context: RouteContext) {
  return serveWicklineAsset(request, context);
}
