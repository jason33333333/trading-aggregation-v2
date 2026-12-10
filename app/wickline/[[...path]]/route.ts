import { getCloudflareContext } from "@opennextjs/cloudflare";

export const dynamic = "force-dynamic";

function assetRequest(request: Request) {
  const url = new URL(request.url);
  if (url.pathname === "/wickline" || url.pathname === "/wickline/") {
    url.pathname = "/wickline/index.html";
  }
  return new Request(url, request);
}

async function serveWicklineAsset(request: Request) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method Not Allowed", {
      status: 405,
      headers: { Allow: "GET, HEAD" },
    });
  }

  const { env } = getCloudflareContext();
  const assets = env.ASSETS;
  if (!assets) {
    return new Response("Static asset binding ASSETS is unavailable.", {
      status: 503,
      headers: { "Cache-Control": "no-store" },
    });
  }

  // Fetch directly from the Worker's static asset binding. This avoids
  // falling through to the Next.js 404 page when a nested public asset
  // path is routed through the OpenNext worker.
  return assets.fetch(assetRequest(request));
}

export const GET = serveWicklineAsset;
export const HEAD = serveWicklineAsset;
