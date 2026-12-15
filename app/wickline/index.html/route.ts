import { getCloudflareContext } from "@opennextjs/cloudflare";

/**
 * Serve the Wickline entry HTML through the Worker's explicit ASSETS binding.
 * This avoids inconsistent edge handling of the .html asset URL while leaving
 * all referenced CSS/JS/images as ordinary static assets under /wickline/.
 */
export async function GET(request: Request) {
  const { env } = await getCloudflareContext({ async: true });
  const assets = (env as unknown as {
    ASSETS?: { fetch: (request: Request) => Promise<Response> };
  }).ASSETS;

  if (!assets || typeof assets.fetch !== "function") {
    return new Response("Wickline static asset binding is unavailable", {
      status: 503,
      headers: { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  const response = await assets.fetch(request);
  if (response.status !== 200) {
    return new Response("Wickline entry asset unavailable from Cloudflare ASSETS binding", {
      status: 502,
      headers: { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "public, max-age=60, s-maxage=300");
  headers.set("X-Wickline-Entry", "cloudflare-assets-binding");
  return new Response(response.body, { status: 200, headers });
}
