import { getCloudflareContext } from "@opennextjs/cloudflare";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function serveWicklineIndex(request: Request) {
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

  // The browser requests /wickline as a document (Accept: text/html). Do not
  // forward that negotiation header to the static asset binding: it can make
  // the HTML asset lookup return 404 even though /wickline/index.html exists.
  // Match the catch-all asset route and request the exact static object.
  const assetRequest = new Request("https://assets.local/wickline/index.html", {
    method: request.method,
    headers: { Accept: "*/*", "Cache-Control": "no-cache", Pragma: "no-cache" },
  });
  const response = await assets.fetch(assetRequest);
  const headers = new Headers(response.headers);
  headers.set("X-Wickline-Asset-Route", "worker-assets-binding-index");
  headers.set("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");

  if (!response.ok) {
    console.error("[wickline-assets] index lookup failed", {
      path: "/wickline/index.html",
      status: response.status,
    });
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export async function GET(request: Request) {
  return serveWicklineIndex(request);
}

export async function HEAD(request: Request) {
  return serveWicklineIndex(request);
}
