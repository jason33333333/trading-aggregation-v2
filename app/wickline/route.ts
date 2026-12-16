export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Let Cloudflare's static-assets layer serve the Wickline app and every
// JS/CSS/module asset directly. Only the clean legacy entry URL reaches this
// route; the browser preserves the symbol/timeframe fragment on redirect.
export async function GET(request: Request) {
  const url = new URL(request.url);
  url.pathname = "/wickline/index.html";
  return Response.redirect(url.toString(), 307);
}

export async function HEAD(request: Request) {
  const url = new URL(request.url);
  url.pathname = "/wickline/index.html";
  return Response.redirect(url.toString(), 307);
}
