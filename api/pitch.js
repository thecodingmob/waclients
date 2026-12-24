// Sendpitch pitch generator — Vercel serverless function.
// Uses Context.dev (required by Hackmas): Brand lookup + Web Scrape.
// Set CONTEXT_API_KEY in Vercel environment variables. Never commit the key.
// Without a key it returns clearly-labelled demo data so the UI can be tested.

const CONTEXT_BASE = "https://api.context.dev/v1";
const { guard, cacheGet, cacheSet, cleanText, fetchWithTimeout } = require("./_guard");
const { userFromRequest, checkAndRecordUsage, rest } = require("./_supabase");
const crypto = require("crypto");

function cleanDomain(input) {
  let value = String(input || "").trim();
  if (!value) return null;
  if (!/^https?:\/\//i.test(value)) value = "https://" + value;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    if (!host.includes(".")) return null;
    if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) return null;
    if (/^(\d{1,3}\.){3}\d{1,3}$/.test(host) || host.includes(":")) return null; // no raw IPs
    if (url.username || url.password) return null;
    if (url.port && !["80", "443"].includes(url.port)) return null;
    return { url: url.toString(), domain: url.hostname.replace(/^www\./, "") };
  } catch {
    return null;
  }
}

function titleCaseDomain(domain) {
  const name = domain.split(".")[0].replace(/[-_]+/g, " ");
  return name.replace(/\b\w/g, (c) => c.toUpperCase());
}

async function contextPost(path, body, apiKey) {
  const res = await fetchWithTimeout(CONTEXT_BASE + path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* keep null */ }
  if (!res.ok) {
    const message = (data && (data.message || data.error)) || `Context.dev ${path} failed (${res.status})`;
    throw new Error(message);
  }
  return data;
}

function pickBrand(brandData, domain) {
  const brand = (brandData && (brandData.brand || brandData.data || brandData)) || {};
  const colors = brand.colors || brand.styleguide?.colors || [];
  const colorList = Array.isArray(colors)
    ? colors.map((c) => (typeof c === "string" ? c : c.hex || c.value)).filter(Boolean)
    : Object.values(colors).filter((c) => typeof c === "string");
  const logos = brand.logos || (brand.logo ? [brand.logo] : []);
  const logo = logos.length
    ? (typeof logos[0] === "string" ? logos[0] : logos[0].url || logos[0].src || null)
    : null;
  return {
    name: brand.name || brand.company_name || titleCaseDomain(domain),
    description: brand.description || brand.tagline || "",
    logo,
    colors: colorList.slice(0, 5),
    fonts: (brand.fonts || []).map((f) => (typeof f === "string" ? f : f.family || f.name)).filter(Boolean).slice(0, 3),
  };
}

function analyseMarkdown(markdown, url) {
  const md = String(markdown || "");
  const headings = [...md.matchAll(/^#{1,2}\s+(.+)$/gm)].map((m) => m[1].trim()).slice(0, 6);
  const hasPhone = /(\+?\d[\d\s()-]{7,}\d)/.test(md);
  const hasEmail = /[\w.+-]+@[\w-]+\.[\w.]+/.test(md);
  const hasWhatsApp = /wa\.me|whatsapp/i.test(md);
  const hasCTA = /(book|call|order|buy|get started|contact|quote|appointment|shop)/i.test(md);
  const wordCount = md.split(/\s+/).filter(Boolean).length;

  const problems = [];
  if (!url.startsWith("https://")) problems.push("The site is not on HTTPS, which can make visitors distrust it before they even read the offer.");
  if (!hasWhatsApp && !hasPhone) problems.push("No phone or WhatsApp contact is easy to find on the homepage, so ready buyers have to hunt before they can reach the business.");
  if (!hasCTA) problems.push("There is no clear call to action telling visitors what to do next.");
  if (headings.length < 2) problems.push("The homepage has very little heading structure, so visitors cannot quickly scan what the business offers.");
  if (wordCount < 250) problems.push("The homepage says very little about the offer, services or proof, which leaves visitors guessing.");
  if (!hasEmail && !hasPhone && !hasWhatsApp) problems.push("No direct contact detail was found in the page content we checked.");
  if (problems.length === 0) problems.push("The basics are present, so the pitch should focus on a sharper hero, stronger proof and a faster path to contact.");

  return { headings, hasPhone, hasEmail, hasWhatsApp, hasCTA, wordCount, problems: problems.slice(0, 3) };
}

function buildOutreach({ businessName, designerName, pitchUrl }) {
  const from = designerName ? ` I am ${designerName}.` : "";
  const linkLine = pitchUrl ? `\n\nI made a quick preview here: ${pitchUrl}` : "";
  return {
    opener: `Hello ${businessName} team.${from} I looked at your website and made a free preview of how your homepage could look, using your own brand. No obligation, just thought you should see it before deciding anything.${linkLine}\n\nWant me to send the full version here on WhatsApp?`,
    followUp1: `Hello again. Just checking if you saw the homepage preview I made for ${businessName}. I can adjust the colours, wording or photos to match exactly what you want.`,
    followUp2: `Last message from me on this. If a new website is not a priority now, no problem at all. If it is, I can build the full version and you only pay when you are happy with the direction.`,
  };
}

async function generatePitch({ prospectUrl, designerName, designerPrice, designerWhatsapp, pitchUrl }) {
  designerName = cleanText(designerName, 60);
  designerPrice = cleanText(designerPrice, 30);
  designerWhatsapp = cleanText(designerWhatsapp, 20);
  const parsed = cleanDomain(cleanText(prospectUrl, 200));
  if (!parsed) {
    const err = new Error("Enter a valid website link, for example example.com");
    err.status = 400;
    throw err;
  }
  const apiKey = process.env.CONTEXT_API_KEY;
  let brand, analysis, screenshot = null, demo = false;

  if (apiKey) {
    const [brandResult, scrapeResult] = await Promise.allSettled([
      contextPost("/brand", { type: "by_domain", domain: parsed.domain }, apiKey),
      contextPost("/web/scrape", {
        url: parsed.url,
        formats: { markdown: true, screenshot: true },
        screenshotParams: { area: "viewport" },
      }, apiKey),
    ]);
    if (scrapeResult.status === "rejected" && brandResult.status === "rejected") {
      throw new Error("We could not read that website. Check the link and try again.");
    }
    brand = pickBrand(brandResult.status === "fulfilled" ? brandResult.value : null, parsed.domain);
    const scrape = scrapeResult.status === "fulfilled" ? scrapeResult.value : {};
    const markdown = scrape.markdown?.data || scrape.data?.markdown || scrape.markdown || "";
    screenshot = scrape.screenshot?.data || scrape.screenshot?.url || scrape.data?.screenshot || null;
    analysis = analyseMarkdown(markdown, parsed.url);
  } else {
    demo = true;
    brand = {
      name: titleCaseDomain(parsed.domain),
      description: "Demo preview. Connect CONTEXT_API_KEY to generate from the real website.",
      logo: null,
      colors: ["#0D0D0D", "#FF4D1C", "#FFB800", "#FAF7F2"],
      fonts: [],
    };
    analysis = analyseMarkdown("", parsed.url);
  }

  return {
    demo,
    prospect: { url: parsed.url, domain: parsed.domain, screenshot },
    brand,
    analysis,
    designer: { name: designerName || "", price: designerPrice || "", whatsapp: String(designerWhatsapp || "").replace(/\D/g, "") },
    outreach: buildOutreach({ businessName: brand.name, designerName, pitchUrl }),
    generatedAt: new Date().toISOString(),
  };
}

module.exports = async (req, res) => {
  if (!guard(req, res, { route: "pitch", perIpPerHour: 5, globalPerDay: 100 })) return;
  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const user = await userFromRequest(req);
    if (!user) return res.status(401).json({ error: "Create a free account to continue." });
    const quota = await checkAndRecordUsage(user, "pitch");
    if (!quota.ok) return res.status(429).json({ error: quota.error, quota });
    const pitch = await generatePitch(body);
    let slug = null;
    if (!pitch.demo) {
      slug = crypto.randomBytes(6).toString("base64url").toLowerCase();
      const paid = quota && quota.plan !== "free";
      await rest("pitches", { method: "POST", body: JSON.stringify({
        user_id: user.id, slug, prospect_domain: pitch.prospect.domain,
        payload: { brand: pitch.brand, prospect: pitch.prospect, analysis: pitch.analysis,
                   designer: pitch.designer, outreach: pitch.outreach },
        watermark: !paid }) }).catch(() => { slug = null; });
    }
    res.status(200).json({ ...pitch, quota, slug, signedIn: true });
  } catch (err) {
    res.status(err.status || 502).json({ error: err.message || "Generation failed" });
  }
};

module.exports.generatePitch = generatePitch;
module.exports.cleanDomain = cleanDomain;
module.exports.analyseMarkdown = analyseMarkdown;
