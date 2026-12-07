import type { NextConfig } from "next";

// Explicitly expose the public Turnstile site key to the client bundle at build time.
// The matching secret key remains configured only in Supabase Auth.
const nextConfig: NextConfig = {
  reactStrictMode: true,
  env: {
    NEXT_PUBLIC_TURNSTILE_SITE_KEY:
      process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "",
  },
};

export default nextConfig;
