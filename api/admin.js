// Super-user moderation API. Access: signed-in Supabase user whose email is
// in the ADMIN_EMAILS env var (comma-separated). Anonymous -> 401, others -> 403.
const { userFromRequest, rest, period, isAdmin, countRows } = require("./_supabase");

const PLANS = {
  free: { lead_searches_per_month: 5, pitches_per_month: 3 },
  founding: { lead_searches_per_month: 100, pitches_per_month: 20 },
  agency: { lead_searches_per_month: 400, pitches_per_month: 60 },
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function dashboard() {
  const p = period();
  const [users, searchesMonth, pitchesTotal, paymentsTotal,
         profiles, entitlements, usage, pitches, searches, payments, allOpens, allPayments] =
    await Promise.all([
      countRows("profiles?select=id"),
      countRows(`usage_events?kind=eq.lead_search&period=eq.${p}&select=id`),
      countRows("pitches?select=id"),
      countRows("payments?select=id"),
      rest("profiles?select=id,email,display_name,created_at&order=created_at.desc&limit=50"),
      rest("entitlements?select=user_id,plan,status,lead_searches_per_month,pitches_per_month"),
      rest(`usage_events?period=eq.${p}&select=user_id,kind&limit=10000`),
      rest("pitches?select=slug,prospect_domain,opens,status,user_id,created_at&order=created_at.desc&limit=50"),
      rest("lead_searches?select=niche,city,service,user_id,created_at&order=created_at.desc&limit=30"),
      rest("payments?select=provider,provider_order_id,plan,amount_cents,currency,status,user_id,created_at&order=created_at.desc&limit=30"),
      rest("pitches?select=opens&limit=10000"),
      rest("payments?select=provider,amount_cents,status&limit=10000"),
    ]);
  const entByUser = Object.fromEntries((entitlements || []).map(e => [e.user_id, e]));
  const emailByUser = Object.fromEntries((profiles || []).map(u => [u.id, u.email]));
  // Owner emails for rows whose owner is outside the recent-profiles window.
  const missing = [...new Set([...(pitches || []), ...(searches || []), ...(payments || [])]
    .map(r => r.user_id).filter(id => id && !emailByUser[id]))];
  if (missing.length) {
    const extra = await rest(`profiles?id=in.(${missing.join(",")})&select=id,email`).catch(() => []);
    (extra || []).forEach(u => { emailByUser[u.id] = u.email; });
  }
  const usageByUser = {};
  (usage || []).forEach(u => {
    usageByUser[u.user_id] = usageByUser[u.user_id] || { lead_search: 0, pitch: 0 };
    if (usageByUser[u.user_id][u.kind] !== undefined) usageByUser[u.user_id][u.kind] += 1;
  });
  // Revenue = real Paystack money only. Test-mode charges are recorded as
  // provider "paystack_test" / status "test_success" and never count here.
  const revenueCents = (allPayments || [])
    .filter(pay => pay.provider === "paystack" && pay.status === "success")
    .reduce((sum, pay) => sum + (pay.amount_cents || 0), 0);
  return {
    totals: {
      users, searchesThisMonth: searchesMonth, pitches: pitchesTotal,
      pitchOpens: (allOpens || []).reduce((sum, x) => sum + (x.opens || 0), 0),
      payments: paymentsTotal, revenueCents,
    },
    users: (profiles || []).map(u => ({
      id: u.id, email: u.email, created_at: u.created_at,
      plan: entByUser[u.id]?.plan || "free",
      status: entByUser[u.id]?.status || "active",
      usage: usageByUser[u.id] || { lead_search: 0, pitch: 0 },
    })),
    pitches: (pitches || []).map(x => ({ ...x, ownerEmail: emailByUser[x.user_id] || null })),
    searches: (searches || []).map(x => ({ ...x, ownerEmail: emailByUser[x.user_id] || null })),
    payments: (payments || []).map(x => ({ ...x, ownerEmail: emailByUser[x.user_id] || null })),
  };
}

async function setEntitlement(userId, patch) {
  const rows = await rest(`entitlements?user_id=eq.${userId}`, {
    method: "PATCH", body: JSON.stringify({ ...patch, updated_at: new Date().toISOString() }),
  });
  if (!rows || !rows.length) {
    await rest("entitlements", { method: "POST", body: JSON.stringify({ user_id: userId, ...patch }) });
  }
}

module.exports = async (req, res) => {
  const user = await userFromRequest(req);
  if (!user) return res.status(401).json({ error: "Sign in first." });
  if (!isAdmin(user)) return res.status(403).json({ error: "Admin access only." });
  try {
    if (req.method === "GET") return res.status(200).json(await dashboard());
    if (req.method !== "POST") return res.status(405).json({ error: "GET or POST only." });
    const origin = req.headers.origin, host = req.headers.host;
    if (origin && host) {
      try { if (new URL(origin).host !== host) return res.status(403).json({ error: "Cross-site requests are not allowed." }); }
      catch { return res.status(403).json({ error: "Bad origin." }); }
    }
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const { action, userId, plan, slug } = body;
    if (action === "set_plan") {
      if (!UUID.test(userId || "") || !PLANS[plan])
        return res.status(400).json({ error: "Pick a user and a valid plan (free, founding, agency)." });
      await setEntitlement(userId, { plan, ...PLANS[plan] });
      return res.status(200).json({ ok: true, message: `Plan set to ${plan}.` });
    }
    if (action === "suspend" || action === "reactivate") {
      if (!UUID.test(userId || "")) return res.status(400).json({ error: "Pick a user." });
      if (action === "suspend" && userId === user.id)
        return res.status(400).json({ error: "You cannot suspend your own admin account." });
      await setEntitlement(userId, { status: action === "suspend" ? "suspended" : "active" });
      return res.status(200).json({ ok: true, message: action === "suspend" ? "User suspended." : "User reactivated." });
    }
    if (action === "delete_pitch") {
      const clean = String(slug || "").trim().slice(0, 80);
      if (!clean) return res.status(400).json({ error: "Pick a pitch." });
      const rows = await rest(`pitches?slug=eq.${encodeURIComponent(clean)}`, { method: "DELETE" });
      if (!rows || !rows.length) return res.status(404).json({ error: "Pitch not found." });
      return res.status(200).json({ ok: true, message: "Pitch deleted." });
    }
    return res.status(400).json({ error: "Unknown action." });
  } catch (e) { return res.status(502).json({ error: e.message }); }
};
