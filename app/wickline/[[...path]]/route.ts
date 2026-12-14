import { getCloudflareContext } from "@opennextjs/cloudflare";

export const dynamic = "force-dynamic";

function assetRequest(request: Request) {
  const url = new URL(request.url);
  if (url.pathname === "/wickline" || url.pathname === "/wickline/") {
    url.pathname = "/wickline/index.html";
  }
  // The browser keeps its original query (for example ?embed=1), but the
  // static asset lookup must use only the canonical file path. This avoids
  // treating application query parameters as part of the asset lookup key.
  url.search = "";
  url.hash = "";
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
  const primaryResponse = await assets.fetch(assetRequest(request));
  if (primaryResponse.status !== 404) {
    return primaryResponse;
  }

  // Some Cloudflare asset manifests may expose copied public files at their
  // original public-root path. Retry that canonical path before returning 404.
  const url = new URL(request.url);
  url.search = "";
  url.hash = "";
  if (!url.pathname.startsWith("/wickline/")) {
    return primaryResponse;
  }
  url.pathname = url.pathname.slice("/wickline".length);
  const fallbackRequest = new Request(url, request);
  const fallbackResponse = await assets.fetch(fallbackRequest);
  return fallbackResponse.status === 404 ? primaryResponse : fallbackResponse;
}

export const GET = serveWicklineAsset;
export const HEAD = serveWicklineAsset;
