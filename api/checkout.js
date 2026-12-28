// Paystack checkout initialization. Signed-in users only.
// Secret key lives only in Vercel env (PAYSTACK_SECRET_KEY), never in chat/code.
const crypto = require("crypto");
const { userFromRequest } = require("./_supabase");
const { guard, fetchWithTimeout } = require("./_guard");

const PLANS = {
  founding: { env: "PAYSTACK_FOUNDING_KOBO", fallback: 7500000 },  // ₦75,000
  agency:   { env: "PAYSTACK_AGENCY_KOBO",   fallback: 15000000 }, // ₦150,000
};
const amountFor = plan => {
  const n = Number(process.env[PLANS[plan].env]);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : PLANS[plan].fallback;
};

module.exports = async (req, res) => {
  if (!guard(req, res, { route: "checkout", perIpPerHour: 20, globalPerDay: 500 })) return;
  const user = await userFromRequest(req);
  if (!user) return res.status(401).json({ error: "Create a free account or sign in first, then choose your plan." });
  if (!user.email) return res.status(400).json({ error: "Your account has no email for checkout." });
  const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
  const plan = String(body.plan || "").toLowerCase();
  if (!PLANS[plan]) return res.status(400).json({ error: "Choose the founding or agency plan." });
  const secret = process.env.PAYSTACK_SECRET_KEY || "";
  if (!secret) return res.status(503).json({ error: "Checkout is not switched on yet. Please try again shortly or contact support." });
  // Test-mode guard: while a sk_test_ key is in production (pre-launch
  // verification), only allowlisted emails may check out, so nobody can
  // upgrade for free with a Paystack test card. Live keys are unaffected.
  if (secret.startsWith("sk_test_")) {
    const allowed = (process.env.PAYSTACK_TEST_EMAILS || "thisismegoodness@gmail.com")
      .split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
    if (!allowed.includes(String(user.email).toLowerCase())) {
      return res.status(503).json({ error: "Checkout is not switched on yet. Please try again shortly or contact support." });
    }
  }
  const reference = `sp_${plan}_${crypto.randomBytes(9).toString("hex")}`;
  try {
    const r = await fetchWithTimeout("https://api.paystack.co/transaction/initialize", {
      method: "POST",
      headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        email: user.email,
        amount: amountFor(plan),
        currency: "NGN",
        reference,
        callback_url: "https://sendpitch.cv/account.html?paid=1",
        metadata: { user_id: user.id, plan, product: "Sendpitch" },
      }),
    }, 20000);
    const data = await r.json().catch(() => null);
    if (!r.ok || !data || !data.status || !data.data?.authorization_url) {
      return res.status(502).json({ error: "Paystack could not start checkout. Please try again." });
    }
    res.status(200).json({ authorization_url: data.data.authorization_url, reference, plan });
  } catch (e) {
    res.status(502).json({ error: "Paystack could not start checkout. Please try again." });
  }
};
