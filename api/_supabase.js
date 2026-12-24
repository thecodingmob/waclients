// Supabase REST helpers (no SDK dependency). Service role stays server-side.
const URL_ = () => (process.env.SUPABASE_URL || "").replace(/\/$/, "");
const ANON = () => process.env.SUPABASE_ANON_KEY || "";
const SERVICE = () => process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const configured = () => Boolean(URL_() && ANON() && SERVICE());

async function userFromRequest(req) {
  const auth = req.headers.authorization || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token || !configured()) return null;
  const res = await fetch(`${URL_()}/auth/v1/user`, {
    headers: { apikey: ANON(), Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return null;
  const user = await res.json();
  return user && user.id ? user : null;
}
async function rest(path, options = {}) {
  const res = await fetch(`${URL_()}/rest/v1/${path}`, {
    ...options,
    headers: {
      apikey: SERVICE(), Authorization: `Bearer ${SERVICE()}`,
      "Content-Type": "application/json", Prefer: "return=representation",
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  let data = null; try { data = text ? JSON.parse(text) : null; } catch {}
  if (!res.ok) throw new Error(`Supabase ${path} failed (${res.status})`);
  return data;
}
const period = () => new Date().toISOString().slice(0, 7);
// Super-user allowlist from env only, comma-separated, case-insensitive.
const adminEmails = () => (process.env.ADMIN_EMAILS || "")
  .split(",").map(e => e.trim().toLowerCase()).filter(Boolean);
const isAdmin = user => Boolean(user && user.email &&
  adminEmails().includes(String(user.email).trim().toLowerCase()));
async function countRows(path) {
  const res = await fetch(`${URL_()}/rest/v1/${path}`, {
    headers: { apikey: SERVICE(), Authorization: `Bearer ${SERVICE()}`,
      Prefer: "count=exact", Range: "0-0" },
  });
  if (!res.ok) throw new Error(`Supabase count failed (${res.status})`);
  const range = res.headers.get("content-range") || "";
  const total = Number(range.split("/")[1]);
  return Number.isFinite(total) ? total : 0;
}
async function checkAndRecordUsage(user, kind) {
  const ents = await rest(`entitlements?user_id=eq.${user.id}&select=*`);
  const ent = ents && ents[0];
  if (!ent) return { ok: false, error: "No plan found for this account." };
  if (ent.status && ent.status !== "active") return { ok: false, plan: ent.plan,
    error: "Your account is suspended. Contact support if you think this is a mistake." };
  const limit = kind === "lead_search" ? ent.lead_searches_per_month : ent.pitches_per_month;
  const rows = await rest(`usage_events?user_id=eq.${user.id}&kind=eq.${kind}&period=eq.${period()}&select=id`);
  const used = rows ? rows.length : 0;
  if (used >= limit) return { ok: false, plan: ent.plan, used, limit,
    error: `Monthly ${kind === "lead_search" ? "lead search" : "pitch"} limit reached (${used}/${limit} on ${ent.plan}). Upgrade to founding for more.` };
  await rest("usage_events", { method: "POST", body: JSON.stringify({
    user_id: user.id, kind, period: period(),
    idempotency_key: `${kind}:${Date.now()}:${Math.random().toString(36).slice(2, 10)}`,
  })});
  return { ok: true, plan: ent.plan, used: used + 1, limit };
}
module.exports = { configured, userFromRequest, rest, checkAndRecordUsage, period, isAdmin, countRows,
  publicConfig: () => ({ supabaseUrl: URL_(), supabaseAnonKey: ANON() }) };
