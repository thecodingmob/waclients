// Sendpitch lead search. Uses Context.dev Web Search (Hackmas required tool).
// CONTEXT_API_KEY (or CONTEXT_DEV_API_KEY) must be set in Vercel env vars; never in code/chat.
const { guard, cacheGet, cacheSet, cleanText, fetchWithTimeout } = require("./_guard");
const { userFromRequest, checkAndRecordUsage, rest } = require("./_supabase");

function cleanTitle(t = "") {
  return t.split(/[|\-–—:]/)[0].trim().slice(0, 80) || "Local business";
}
function domainOf(url = "") {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; }
}
function extractPhone(text = "") {
  const wa = text.match(/wa\.me\/(\d{7,15})/i);
  if (wa) return { phone: wa[1], whatsapp: true };
  const m = text.match(/(\+?\d[\d\s().-]{7,}\d)/);
  if (!m) return { phone: "", whatsapp: false };
  const digits = m[1].replace(/\D/g, "");
  if (digits.length < 9 || digits.length > 15) return { phone: "", whatsapp: false };
  return { phone: digits, whatsapp: /whatsapp/i.test(text) };
}
function extractEmail(text = "") {
  const m = text.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i);
  return m ? m[0] : "";
}
const SOCIAL = /(instagram|facebook|tiktok|linktr\.ee|wa\.me|whatsapp)/i;
const DIRECTORY = /(yelp|tripadvisor|google\.com\/maps|bing\.com|yellowpages|foursquare|zomato|justdial|hotfrog|cylex|findopen|mapquest)/i;

function scoreLead(lead) {
  let s = 30; const why = [];
  if (lead.whatsapp) { s += 30; why.push("WhatsApp contact found"); }
  else if (lead.phone) { s += 20; why.push("Phone number listed"); }
  if (lead.socialOnly) { s += 25; why.push("Only social/WhatsApp presence, no real website"); }
  else if (lead.directory) { s += 10; why.push("Listed on directories, weak own presence"); }
  else { why.push("Has a website you can improve"); }
  if (lead.email) { s += 10; why.push("Email found"); }
  return { score: Math.min(98, s), why };
}

function outreach(lead, { niche, city, service, freelancerName }) {
  const name = freelancerName || "I";
  const opener = `Hello ${lead.name}, I found you while looking at ${niche} in ${city}. I help local businesses get more enquiries with ${service || "a simple website and WhatsApp ordering"}. I noticed ${lead.socialOnly ? "you are mainly on social media/WhatsApp without your own website" : "your online presence could bring you more customers"}. Can I send you a quick idea for ${lead.name}? ${freelancerName ? "- " + freelancerName : ""}`.trim();
  const follow = `Hello ${lead.name}, just following up. I can show you a sample first before you decide anything. Would a short look this week help?`;
  return { opener, follow };
}

async function contextSearch(apiKey, query) {
  const res = await fetchWithTimeout("https://api.context.dev/v1/web/search", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ query, numResults: 10, highlightsOptions: { enabled: true } }),
  });
  if (!res.ok) {
    // Retry plain search if highlights shape is rejected.
    const retry = await fetchWithTimeout("https://api.context.dev/v1/web/search", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ query, numResults: 10 }),
    });
    if (!retry.ok) throw new Error(`Context.dev search failed (${retry.status})`);
    return retry.json();
  }
  return res.json();
}

function toLeads(data, ctx) {
  const results = data.results || data.data || [];
  const seen = new Set(); const leads = [];
  for (const r of results) {
    const url = r.url || r.link || "";
    const domain = domainOf(url);
    const name = cleanTitle(r.title || domain);
    const key = (name + domain).toLowerCase();
    if (!name || seen.has(key)) continue;
    seen.add(key);
    const extra = [r.highlights, r.markdown].map(v => {
      if (!v) return "";
      if (typeof v === "string") return v;
      const inner = v.highlights || v.markdown || v.text || "";
      return Array.isArray(inner) ? inner.join(" ") : String(inner || "");
    }).join(" ");
    const text = [r.description || r.snippet || "", extra].join(" ");
    const { phone, whatsapp } = extractPhone(text + " " + url);
    const lead = {
      name, url, domain,
      description: (r.description || r.snippet || "").slice(0, 220),
      phone, whatsapp, email: extractEmail(text),
      socialOnly: SOCIAL.test(url), directory: DIRECTORY.test(url),
    };
    Object.assign(lead, scoreLead(lead));
    Object.assign(lead, outreach(lead, ctx));
    leads.push(lead);
  }
  return leads.sort((a, b) => b.score - a.score);
}

function demoLeads(ctx) {
  const samples = [
    { name: "Sample Salon (demo)", url: "https://instagram.com", domain: "instagram.com", description: "Demo lead. Add CONTEXT_API_KEY in Vercel to search real businesses.", phone: "", whatsapp: true, email: "", socialOnly: true, directory: false },
    { name: "Sample Dental Clinic (demo)", url: "https://example.com", domain: "example.com", description: "Demo lead showing score, why-to-pitch and outreach copy.", phone: "", whatsapp: false, email: "", socialOnly: false, directory: true },
  ];
  return samples.map(l => ({ ...l, ...scoreLead(l), ...outreach(l, ctx) }));
}

async function findLeads(input) {
  const niche = cleanText(input.niche, 60);
  const city = cleanText(input.city, 60);
  if (!niche || !city) throw new Error("Add a niche and a city, e.g. dentists in Austin.");
  const ctx = { niche, city, service: cleanText(input.service, 80), freelancerName: cleanText(input.freelancerName, 60) };
  const apiKey = process.env.CONTEXT_API_KEY || process.env.CONTEXT_DEV_API_KEY;
  if (!apiKey) return { demo: true, leads: demoLeads(ctx), query: `${niche} in ${city}` };
  const cacheKey = `leads:${niche.toLowerCase()}|${city.toLowerCase()}|${ctx.service.toLowerCase()}`;
  const cached = cacheGet(cacheKey);
  if (cached) return { ...cached, cached: true };
  const queries = [
    `${niche} in ${city} WhatsApp contact phone`,
    `${niche} ${city} Instagram Facebook contact`,
  ];
  const all = [];
  for (const q of queries) {
    const data = await contextSearch(apiKey, q);
    all.push(...toLeads(data, ctx));
  }
  const seen = new Set();
  const leads = all.filter(l => { const k = l.name.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => b.score - a.score).slice(0, 12);
  const result = { demo: false, leads, query: queries[0] };
  cacheSet(cacheKey, result, 6 * 3600_000);
  return result;
}

module.exports = async (req, res) => {
  if (!guard(req, res, { route: "leads", perIpPerHour: 5, globalPerDay: 200 })) return;
  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const user = await userFromRequest(req);
    if (!user) return res.status(401).json({ error: "Create a free account to continue." });
    const quota = await checkAndRecordUsage(user, "lead_search");
    if (!quota.ok) return res.status(429).json({ error: quota.error, quota });
    const result = await findLeads(body);
    if (!result.demo) {
      rest("lead_searches", { method: "POST", body: JSON.stringify({
        user_id: user.id, niche: cleanText(body.niche, 60), city: cleanText(body.city, 60),
        service: cleanText(body.service, 80), results: result.leads }) }).catch(() => {});
    }
    res.status(200).json({ ...result, quota, signedIn: true });
  } catch (e) {
    res.status(400).json({ error: e.message || "Search failed. Try another niche or city." });
  }
};
module.exports.findLeads = findLeads;
module.exports.toLeads = toLeads;
