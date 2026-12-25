export function normalizeHttpsHost(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) return null;
    const host = url.hostname.toLowerCase().replace(/\\.$/, "");
    if (!host.includes(".") || host === "localhost" || host.length > 253) return null;
    return host;
  } catch {
    return null;
  }
}

export function hasVerifiedOfficialDomain(websiteUrl, evidenceRows, now = Date.now()) {
  const host = normalizeHttpsHost(websiteUrl);
  if (!host || !Array.isArray(evidenceRows)) return false;
  return evidenceRows.some(row => {
    if (!row || row.verification_status !== "verified") return false;
    if (typeof row.website_host !== "string" || row.website_host.toLowerCase() !== host) return false;
    if (row.expires_at) {
      const expiry = Date.parse(row.expires_at);
      if (!Number.isFinite(expiry) || expiry <= now) return false;
    }
    return true;
  });
}
