import { getCloudflareContext } from "@opennextjs/cloudflare";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ path: string[] }> };

async function serveWicklineAsset(request: Request, context: RouteContext) {
  const { path } = await context.params;
  if (!Array.isArray(path) || path.length === 0 || path.some((part) => !/^[A-Za-z0-9._-]+$/.test(part) || part === "." || part === "..")) {
    return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  }

  const { env } = await getCloudflareContext({ async: true });
  const assets = (env as unknown as { ASSETS?: { fetch(input: Request): Promise<Response> } }).ASSETS;
  if (!assets) {
    console.error("[wickline-assets] Cloudflare ASSETS binding is unavailable", { path });
    return new Response("Chart assets are temporarily unavailable", {
      status: 503,
      headers: { "Cache-Control": "no-store" },
    });
  }

  // Use the request's own origin and a normalized path. Do not forward the browser's
  // HTML Accept negotiation to the static binding; the extension sets Content-Type.
  const assetUrl = new URL("https://assets.local/wickline/" + path.join("/"));
  const assetRequest = new Request(assetUrl, {
    method: request.method,
    headers: { Accept: "*/*", "Cache-Control": "no-cache", Pragma: "no-cache" },
  });
  let response = await assets.fetch(assetRequest);
  // Cloudflare's deployed asset manifest has repeatedly returned 404 for the
  // index.html key although the build contains it. Retry the same document under
  // a distinct manifest key that the deploy workflow materializes as entry.html.
  if (!response.ok && path.length === 1 && path[0] === "index.html") {
    const fallbackUrl = new URL("https://assets.local/wickline/entry.html");
    response = await assets.fetch(new Request(fallbackUrl, {
      method: request.method,
      headers: { Accept: "*/*", "Cache-Control": "no-cache", Pragma: "no-cache" },
    }));
  }

  // The legacy /wickline root redirects to entry.html. If Cloudflare's asset
  // manifest omits that alias key at an edge, serve the canonical index document.
  if (!response.ok && path.length === 1 && path[0] === "entry.html") {
    const fallbackUrl = new URL("https://assets.local/wickline/index.html");
    response = await assets.fetch(new Request(fallbackUrl, {
      method: request.method,
      headers: { Accept: "*/*", "Cache-Control": "no-cache", Pragma: "no-cache" },
    }));
  }
  const responseHeaders = new Headers(response.headers);
  responseHeaders.set("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
  responseHeaders.set("X-Wickline-Asset-Route", "worker-assets-binding-catchall-v2");
  if (path[path.length - 1] === "index.html") responseHeaders.set("Cache-Control", "no-cache");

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
