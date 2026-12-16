export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The clean legacy URL redirects to the explicitly staged static entry document.
// Add a per-request nonce and prevent caching the redirect: Cloudflare can otherwise
// retain an edge 404 for /wickline/index.html after a Worker asset deployment.
function redirectToEntry(request: Request) {
  const url = new URL(request.url);
  url.pathname = "/wickline/index.html";
  url.searchParams.set("__ta_entry", String(Date.now()));
  const response = Response.redirect(url.toString(), 307);
  response.headers.set("Cache-Control", "no-store, max-age=0");
  return response;
}

export async function GET(request: Request) {
  return redirectToEntry(request);
}

export async function HEAD(request: Request) {
  return redirectToEntry(request);
}
