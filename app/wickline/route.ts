import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function redirectToWicklineIndex(request: Request) {
  const target = new URL("/wickline/index.html", request.url);
  target.search = new URL(request.url).search;
  return NextResponse.redirect(target, 307);
}

export async function GET(request: Request) {
  return redirectToWicklineIndex(request);
}

export async function HEAD(request: Request) {
  return redirectToWicklineIndex(request);
}
