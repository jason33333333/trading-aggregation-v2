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
  // Use the current Worker origin for the ASSETS binding request. This keeps
  // the binding lookup on the same deployment/asset namespace as the incoming URL.
  const assetUrl = new URL("/wickline/" + path.join("/"), request.url);
  const assetRequest = new Request(assetUrl, {
    method: request.method,
    headers: { Accept: "*/*", "Cache-Control": "no-cache", Pragma: "no-cache" },
  });
  let response = await assets.fetch(assetRequest);
  // Cloudflare's asset manifest omits the .html aliases (and did not expose a
  // .txt alias either). The deployment stages the same HTML as a JavaScript data
  // asset, a type already present in the manifest; decode it here and serve HTML.
  if (!response.ok && path.length === 1 && (path[0] === "index.html" || path[0] === "entry.html")) {
    const fallbackUrl = new URL("/wickline/js/entry-html-data.js", request.url);
    const fallback = await assets.fetch(new Request(fallbackUrl, {
      method: "GET",
      headers: { Accept: "*/*", "Cache-Control": "no-cache", Pragma: "no-cache" },
    }));
    if (fallback.ok) {
      const source = await fallback.text();
      const encoded = source.match(/export const wicklineHtmlBase64 = "([A-Za-z0-9+/=]+)";/)?.[1];
      if (!encoded) {
        response = new Response("Wickline HTML fallback asset is malformed", { status: 500 });
      } else {
        const binary = atob(encoded);
        const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
        const fallbackHeaders = new Headers({
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
          "X-Wickline-Asset-Fallback": "entry-html-js-data",
        });
        response = new Response(request.method === "HEAD" ? null : bytes, {
          status: 200,
          headers: fallbackHeaders,
        });
      }
    } else {
      response = fallback;
    }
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
