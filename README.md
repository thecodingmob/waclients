# WaClients + Wapitch (merged Hackmas product)

WhatsApp-ready client leads for freelancers. Pick a niche and city, get local
businesses with weak or no website, contact routes, lead scores, why-to-pitch,
and ready WhatsApp opener + follow-up messages.

Built for Hackmas (20 Dec 2026 to 20 Jan 2027), ranked by verified profit.
Uses Context.dev Web Search, as required.

## Run / deploy

Static `index.html` + Vercel serverless function `api/leads.js`.
Set `CONTEXT_API_KEY` in Vercel environment variables (never commit it).
Without the key the API returns clearly labelled demo leads.

Pricing being tested: Founding Bundle Lifetime $49 once (100 lead searches + 20 pitches/month), Agency Bundle Lifetime $99 once (400 + 60/month),
with honest monthly search caps. Checkout not wired yet; do not post a payment
ask until a real checkout link replaces the free-search buttons.

## Still to build

- Creem checkout + licence/unlock + search caps
- CSV export
- Saved lead lists
