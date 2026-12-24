// Sendpitch shared helpers: auth token, funnel tracking, escaping.
(function () {
  const hash = new URLSearchParams(location.hash.slice(1));
  if (hash.get("access_token")) {
    localStorage.setItem("sendpitch-token", hash.get("access_token"));
    history.replaceState(null, "", location.pathname + location.search);
  }
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const track = event => { try { const k = "sendpitch-funnel"; const d = JSON.parse(localStorage.getItem(k) || "{}"); d[event] = (d[event] || 0) + 1; localStorage.setItem(k, JSON.stringify(d)); } catch (e) {} };
  const token = () => localStorage.getItem("sendpitch-token") || "";
  const headers = () => token() ? { Authorization: "Bearer " + token() } : {};
  let configPromise = null;
  const config = () => configPromise || (configPromise = fetch("/api/config").then(r => r.json()).catch(() => ({})));
  const me = async () => {
    if (!token()) return null;
    try {
      const r = await fetch("/api/me", { headers: headers() });
      if (!r.ok) { localStorage.removeItem("sendpitch-token"); return null; }
      return await r.json();
    } catch (e) { return null; }
  };
  document.querySelectorAll(".nav a.link").forEach(a => {
    if (a.getAttribute("href") === location.pathname) a.setAttribute("aria-current", "page");
  });
  const gate = (formId) => {
    const form = document.getElementById(formId);
    const card = document.getElementById("signupGate");
    if (!form || !card) return;
    if (!token()) { form.hidden = true; card.hidden = false; }
  };
  const showGate = () => {
    document.querySelectorAll("form.panel").forEach(f => f.hidden = true);
    const card = document.getElementById("signupGate");
    if (card) { card.hidden = false; card.scrollIntoView({ behavior: "smooth", block: "center" }); }
  };
  window.SP = { esc, track, token, headers, config, me, gate, showGate };
})();
