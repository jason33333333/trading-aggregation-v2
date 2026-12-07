import type { NextConfig } from "next";

// Explicitly expose the public Turnstile site key to the client bundle at build time.
// The matching secret key remains configured only in Supabase Auth.
const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Keep the auth entry page fresh so it cannot keep pointing at stale client chunks.
  async headers() {
    return [{
      source: "/login",
      headers: [{ key: "Cache-Control", value: "no-store, no-cache, must-revalidate, max-age=0" }],
    }];
  },
  env: {
    NEXT_PUBLIC_TURNSTILE_SITE_KEY:
      process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "",
  },
};

export default nextConfig;
