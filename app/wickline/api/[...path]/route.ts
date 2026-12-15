import { NextRequest, NextResponse } from "next/server";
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
    return NextResponse.json({
      app: "trading-aggregation-wickline-static",
      mode: "static",
      features: [],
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
