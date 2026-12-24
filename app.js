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
  let mePromise = null;
  const me = () => mePromise || (mePromise = (async () => {
    if (!token()) return null;
    try {
      const r = await fetch("/api/me", { headers: headers() });
      if (!r.ok) { localStorage.removeItem("sendpitch-token"); return null; }
      return await r.json();
    } catch (e) { return null; }
  })());
  // Show the Admin link in nav only to super users (server still enforces).
  if (token()) me().then(m => {
    if (!m || !m.isAdmin) return;
    const add = (container, cls, before) => {
      if (!container || container.querySelector('a[href="/admin.html"]')) return;
      const a = document.createElement("a");
      a.className = cls; a.href = "/admin.html"; a.textContent = "Admin";
      if (location.pathname === "/admin.html") a.setAttribute("aria-current", "page");
      container.insertBefore(a, before || null);
    };
    const nav = document.querySelector(".nav-links");
    add(nav, "link", nav && nav.querySelector(".nav-cta"));
    const mobile = document.querySelector(".mobile-menu-inner");
    add(mobile, "mobile-link", mobile && mobile.querySelector(".mobile-cta"));
  });
  document.querySelectorAll(".nav a.link, .mobile-link").forEach(a => {
    if (a.getAttribute("href") === location.pathname) a.setAttribute("aria-current", "page");
  });

  // Animated hamburger menu
  const burger = document.querySelector(".burger");
  const mobileMenu = document.getElementById("mobileMenu");
  if (burger && mobileMenu) {
    let closeTimer = null;
    const setMenu = (open) => {
      clearTimeout(closeTimer);
      burger.classList.toggle("open", open);
      burger.setAttribute("aria-expanded", String(open));
      burger.setAttribute("aria-label", open ? "Close menu" : "Open menu");
      if (open) {
        mobileMenu.hidden = false;
        requestAnimationFrame(() => requestAnimationFrame(() => mobileMenu.classList.add("open")));
      } else {
        mobileMenu.classList.remove("open");
        closeTimer = setTimeout(() => { mobileMenu.hidden = true; }, 450);
      }
    };
    burger.addEventListener("click", () => setMenu(burger.getAttribute("aria-expanded") !== "true"));
    mobileMenu.querySelectorAll("a").forEach(a => a.addEventListener("click", () => setMenu(false)));
    document.addEventListener("keydown", e => { if (e.key === "Escape" && burger.getAttribute("aria-expanded") === "true") { setMenu(false); burger.focus(); } });
    document.addEventListener("click", e => {
      if (burger.getAttribute("aria-expanded") === "true" && !e.target.closest("header.site")) setMenu(false);
    });
    window.addEventListener("resize", () => { if (window.innerWidth > 860) setMenu(false); });
  }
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
