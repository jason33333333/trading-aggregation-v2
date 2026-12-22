import { NextRequest, NextResponse } from "next/server";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { GET as yahooChartGet } from "@/app/api/yahoo/chart/route";
import { wicklineHtmlBase64 } from "@/lib/wickline-html";
import { wicklineStaticAssets } from "@/lib/wickline-static-assets";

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
            "/BUILD_ID",
            "/favicon.svg",
            "/icon.svg",
            "/wickline",
            "/wickline/",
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
              const contentType = response.headers.get("content-type");
              let bodyBytes = 0;
              let looksLikeHtml: boolean | undefined;
              try {
                const reader = response.body?.getReader();
                if (reader) {
                  const first = await reader.read();
                  bodyBytes = first.value?.byteLength ?? 0;
                  if (path.endsWith(".html")) {
                    const sample = new TextDecoder().decode(first.value?.subarray(0, 256) ?? new Uint8Array());
                    looksLikeHtml = /<!doctype html|<html/i.test(sample);
                  }
                  try { await reader.cancel(); } catch {}
                }
              } catch {}
              return { path, status: response.status, contentType, bodyBytes, ...(looksLikeHtml === undefined ? {} : { looksLikeHtml }) };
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
      ...(url.searchParams.get("assets") === "1" ? {
        workerBundleDiagnostics: {
          htmlBundleBytes: wicklineHtmlBase64.length,
          fallbackAssetPaths: Object.keys(wicklineStaticAssets).sort(),
          fallbackAssetBase64Lengths: Object.fromEntries(
            Object.entries(wicklineStaticAssets).map(([path, asset]) => [path, asset.base64.length])
          ),
        },
      } : {}),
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
