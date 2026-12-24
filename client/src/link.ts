export function readLinkToken(): string | null {
  if (typeof window === "undefined") return null;
  const loc = window.location;
  if (!loc || typeof loc.hash !== "string" || loc.hash.length === 0) return null;

  const rawHash = loc.hash.startsWith("#") ? loc.hash.slice(1) : loc.hash;
  if (rawHash.length === 0) return null;

  const params = new URLSearchParams(rawHash);
  const token = params.get("token");
  if (token === null || token.length === 0) return null;

  params.delete("token");
  const remaining = params.toString();
  const cleanUrl = `${loc.pathname}${loc.search}${remaining.length > 0 ? `#${remaining}` : ""}`;

  const hist = window.history;
  if (hist && typeof hist.replaceState === "function") {
    try {
      hist.replaceState(hist.state ?? null, "", cleanUrl);
    } catch {
      // The token is still returned if the browser refuses to rewrite the address bar.
    }
  }
  return token;
}
