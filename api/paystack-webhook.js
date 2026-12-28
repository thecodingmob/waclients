// Paystack webhook: signature-verified, idempotent payment recording + plan upgrades.
// Set webhook URL in Paystack dashboard to https://sendpitch.cv/api/paystack-webhook
const crypto = require("crypto");
const { rest } = require("./_supabase");

const CAPS = {
  free:     { lead_searches_per_month: 5,   pitches_per_month: 3 },
  founding: { lead_searches_per_month: 100, pitches_per_month: 20 },
  agency:   { lead_searches_per_month: 400, pitches_per_month: 60 },
};
const EXPECTED_KOBO = {
  founding: () => Number(process.env.PAYSTACK_FOUNDING_KOBO) || 7500000,
  agency:   () => Number(process.env.PAYSTACK_AGENCY_KOBO) || 15000000,
};

async function setPlan(userId, plan) {
  const patch = { plan, ...CAPS[plan], status: "active", updated_at: new Date().toISOString() };
  const updated = await rest(`entitlements?user_id=eq.${userId}`, {
    method: "PATCH", body: JSON.stringify(patch) });
  if (!updated || !updated.length) {
    await rest("entitlements", { method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=representation" },
      body: JSON.stringify({ user_id: userId, ...patch }) });
  }
}

async function handleCharge(data) {
  const meta = data.metadata || {};
  const plan = String(meta.plan || "").toLowerCase();
  const userId = meta.user_id;
  const reference = data.reference;
  if (!reference || !userId || !CAPS[plan] || plan === "free") return;
  if (data.currency && data.currency !== "NGN") return;
  if (Number(data.amount) < EXPECTED_KOBO[plan]()) return; // underpaid: never upgrade
  // Test-mode charges (domain: "test") verify the flow and upgrade the test
  // account, but are recorded separately so they never count as revenue or
  // Hackmas profit proof. Refunding the test charge downgrades back to free.
  const isTest = String(data.domain || "").toLowerCase() === "test";
  // Idempotent: provider_order_id is unique; ignore duplicate deliveries.
  await rest("payments?on_conflict=provider_order_id", { method: "POST",
    headers: { Prefer: "resolution=ignore-duplicates,return=representation" },
    body: JSON.stringify({ user_id: userId, provider: isTest ? "paystack_test" : "paystack",
      provider_order_id: reference, plan, amount_cents: Number(data.amount),
      currency: "NGN", status: isTest ? "test_success" : "success", raw: data }) });
  await setPlan(userId, plan);
}

async function handleRefund(data) {
  const reference = data.transaction_reference || data.reference ||
    data.transaction?.reference;
  let userId = data.metadata?.user_id;
  if (reference) {
    const rows = await rest(
      `payments?provider=in.(paystack,paystack_test)&provider_order_id=eq.${encodeURIComponent(reference)}&select=user_id`);
    if (rows && rows[0]) userId = rows[0].user_id;
    await rest(`payments?provider=in.(paystack,paystack_test)&provider_order_id=eq.${encodeURIComponent(reference)}`,
      { method: "PATCH", body: JSON.stringify({ status: "refunded" }) }).catch(() => {});
  }
  if (userId) await setPlan(userId, "free");
}

const handler = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  const secret = process.env.PAYSTACK_SECRET_KEY || "";
  if (!secret) return res.status(503).json({ error: "Webhook not configured." });
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks);
  const signature = String(req.headers["x-paystack-signature"] || "");
  const expected = crypto.createHmac("sha512", secret).update(raw).digest("hex");
  const a = Buffer.from(signature), b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({ error: "Invalid signature." });
  }
  let event;
  try { event = JSON.parse(raw.toString("utf8")); }
  catch { return res.status(400).json({ error: "Bad payload." }); }
  try {
    if (event.event === "charge.success") await handleCharge(event.data || {});
    else if (String(event.event || "").startsWith("refund.") &&
             event.event !== "refund.failed") await handleRefund(event.data || {});
  } catch (e) {
    return res.status(500).json({ error: "Processing failed." }); // Paystack retries
  }
  res.status(200).json({ received: true });
};
handler.config = { api: { bodyParser: false } };
module.exports = handler;
