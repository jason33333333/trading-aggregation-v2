import { getCloudflareContext } from "@opennextjs/cloudflare";
import { LoginForm } from "@/components/LoginForm";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const { env } = await getCloudflareContext({ async: true });
  const siteKey = (env as unknown as { NEXT_PUBLIC_TURNSTILE_SITE_KEY?: string }).NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "";
  return <LoginForm siteKey={siteKey} />;
}
