const { userFromRequest, rest, period, isAdmin } = require("./_supabase");
module.exports = async (req, res) => {
  const user = await userFromRequest(req);
  if (!user) return res.status(401).json({ error: "Sign in first." });
  try {
    const [ents, usage, pitches] = await Promise.all([
      rest(`entitlements?user_id=eq.${user.id}&select=*`),
      rest(`usage_events?user_id=eq.${user.id}&period=eq.${period()}&select=kind`),
      rest(`pitches?user_id=eq.${user.id}&select=slug,prospect_domain,opens,status,created_at&order=created_at.desc&limit=20`),
    ]);
    res.status(200).json({ email: user.email, isAdmin: isAdmin(user), entitlement: ents?.[0] || null,
      usage: { lead_search: usage.filter(u => u.kind === "lead_search").length,
               pitch: usage.filter(u => u.kind === "pitch").length },
      pitches: pitches || [] });
  } catch (e) { res.status(502).json({ error: e.message }); }
};
