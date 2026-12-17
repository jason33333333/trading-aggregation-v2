import { NextRequest, NextResponse } from "next/server";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { GET as yahooChartGet } from "@/app/api/yahoo/chart/route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ path: string[] }> };

/**
 * Compatibility endpoints for older cached Wickline bundles.
 * The embedded chart is a static app, so health must report static mode.
 * Yahoo GC=F history is served by the host site's existing allowlisted route.
 */
export async function GET(request: NextRequest, context: RouteContext) {
  const { path } = await context.params;
  const endpoint = Array.isArray(path) ? path.join("/") : "";

  if (endpoint === "health") {
    const url = new URL(request.url);
    let assetDiagnostics: { bindingAvailable: boolean; probes?: Array<{ path: string; status: number; contentType: string | null }> } | undefined;

    if (url.searchParams.get("assets") === "1") {
      try {
        const { env } = await getCloudflareContext({ async: true });
        const assets = (env as { ASSETS?: { fetch: (request: Request) => Promise<Response> } }).ASSETS;
        if (assets?.fetch) {
          const paths = [
            "/wickline/index.html",
            "/wickline/entry.html",
            "/wickline/js/app.js",
            "/wickline/js/entry-html-data.js",
            "/wickline/css/wickline-options.css",
            "/wickline/favicon.svg",
            "/js/app.js",
          ];
          const probes = await Promise.all(paths.map(async (path) => {
            try {
              const response = await assets.fetch(new Request(new URL(path, request.url), {
                method: "GET",
                headers: { Accept: "*/*" },
              }));
              const result = { path, status: response.status, contentType: response.headers.get("content-type") };
              try { await response.body?.cancel(); } catch {}
              return result;
            } catch {
              return { path, status: 0, contentType: null };
            }
          }));
          assetDiagnostics = { bindingAvailable: true, probes };
        } else {
          assetDiagnostics = { bindingAvailable: false };
        }
      } catch {
        assetDiagnostics = { bindingAvailable: false };
      }
    }

    return NextResponse.json({
      app: "trading-aggregation-wickline-static",
      mode: "static",
      features: [],
      ...(assetDiagnostics ? { assetDiagnostics } : {}),
    }, {
      headers: {
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  if (endpoint === "yahoo/chart") {
    return yahooChartGet(request);
  }

  return NextResponse.json({ error: "Unsupported Wickline compatibility route" }, {
    status: 404,
    headers: { "Cache-Control": "no-store" },
  });
}
