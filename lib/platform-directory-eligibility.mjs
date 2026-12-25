const MARKET_CATEGORIES = new Set([
  "forex", "gold", "stocks", "futures", "crypto",
  "indices", "commodities", "bonds", "options", "funds"
]);

/**
 * A public trading-platform profile must be a market-classified brand with
 * its own official HTTPS website. A regulator's legal-entity record alone
 * is not enough to identify a retail-facing trading platform.
 */
export function isPublicPlatformDirectoryEntry(platform) {
  if (!platform || typeof platform !== "object") return false;
  if (typeof platform.category !== "string"
    || !MARKET_CATEGORIES.has(platform.category.trim().toLowerCase())) return false;
  if (typeof platform.website_url !== "string" || !platform.website_url.trim()) return false;

  try {
    const url = new URL(platform.website_url.trim());
    return url.protocol === "https:"
      && Boolean(url.hostname)
      && !url.username
      && !url.password;
  } catch {
    return false;
  }
}
