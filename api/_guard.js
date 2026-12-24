// Phase 0 abuse guard: per-IP rate limits, global daily budget, input limits.
// NOTE: in-memory counters are per serverless instance, not global. This stops
// casual abuse and credit drain today; Phase 1 moves counters to Upstash Redis.
const crypto = require("crypto");
const buckets = new Map(); // key -> {count, resetAt}
const cache = new Map();   // key -> {value, expiresAt}

function ipOf(req) {
  const fwd = req.headers["x-forwarded-for"];
  const ip = (Array.isArray(fwd) ? fwd[0] : String(fwd || "")).split(",")[0].trim()
    || req.socket?.remoteAddress || "unknown";
  return crypto.createHash("sha256").update(ip).digest("hex").slice(0, 16);
}
function hit(key, limit, windowMs) {
  const now = Date.now();
  const b = buckets.get(key);
  if (!b || b.resetAt <= now) { buckets.set(key, { count: 1, resetAt: now + windowMs }); return { ok: true }; }
  if (b.count >= limit) return { ok: false, retryAfter: Math.ceil((b.resetAt - now) / 1000) };
  b.count += 1; return { ok: true };
}
function guard(req, res, { route, perIpPerHour, globalPerDay }) {
  if (req.method !== "POST") { res.status(405).json({ error: "POST only" }); return false; }
  const origin = req.headers.origin, host = req.headers.host;
  if (origin && host) {
    try { if (new URL(origin).host !== host) { res.status(403).json({ error: "Cross-site requests are not allowed." }); return false; } }
    catch { res.status(403).json({ error: "Bad origin." }); return false; }
  }
  const len = Number(req.headers["content-length"] || 0);
  if (len > 4096) { res.status(413).json({ error: "Request too large." }); return false; }
  const ip = hit(`${route}:ip:${ipOf(req)}`, perIpPerHour, 3600_000);
  if (!ip.ok) {
    res.setHeader("Retry-After", String(ip.retryAfter));
    res.status(429).json({ error: "Free limit reached for this hour. Try again later, or join founding for higher limits." });
    return false;
  }
  const day = new Date().toISOString().slice(0, 10);
  const global = hit(`${route}:global:${day}`, globalPerDay, 86400_000);
  if (!global.ok) {
    res.status(429).json({ error: "Today's free generation budget is used up. Try again tomorrow." });
    return false;
  }
  return true;
}
function cacheGet(key) {
  const c = cache.get(key);
  if (!c || c.expiresAt <= Date.now()) { cache.delete(key); return null; }
  return c.value;
}
function cacheSet(key, value, ttlMs) {
  if (cache.size > 500) cache.clear();
  cache.set(key, { value, expiresAt: Date.now() + ttlMs });
}
function cleanText(v, max) { return String(v || "").trim().slice(0, max); }
async function fetchWithTimeout(url, options, ms = 25000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try { return await fetch(url, { ...options, signal: ctrl.signal }); }
  finally { clearTimeout(t); }
}
module.exports = { guard, cacheGet, cacheSet, cleanText, fetchWithTimeout };
