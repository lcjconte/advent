import HEADING_FONT from "./fonts/mountains-of-christmas-700.woff2";
import DIGITS_FONT from "./fonts/fredoka-700-digits.woff2";

// Served from the Worker, so no request goes to a third party.
const HEADING_FONT_PATH = "/fonts/mountains-of-christmas-700.woff2";
const DIGITS_FONT_PATH = "/fonts/fredoka-700-digits.woff2"; // 0-9 only, for door numbers
const FONTS = { [HEADING_FONT_PATH]: HEADING_FONT, [DIGITS_FONT_PATH]: DIGITS_FONT };

const ORDER = [7,19,2,14,23,5,11,1,17,9,21,3,15,24,8,12,20,6,16,4,22,10,18,13];
const IMAGE_TYPES = ["image/jpeg", "image/png"];
const COOKIE_MAX_AGE = 60 * 60 * 24 * 60; // 60 days

// The viewer's time zone: what their browser reported (tz cookie), else
// Cloudflare's guess from their IP, else UTC. Spoofing it can only gain what
// is already true somewhere on Earth: at most about a day.
function viewerTimeZone(req) {
  let fromCookie = null;
  try { fromCookie = decodeURIComponent(cookieValue(req, "tz") || ""); } catch {}
  for (const tz of [fromCookie, req.cf?.timezone]) {
    if (!tz) continue;
    try { new Intl.DateTimeFormat("en", { timeZone: tz }); return tz; } catch {}
  }
  return "UTC";
}

// Highest door number that may be opened right now (0 = none).
function unlocked(env, tz) {
  if (env.FORCE_DAY) return Math.min(+env.FORCE_DAY, 24); // local testing only
  const [y, m, d] = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date()).split("-").map(Number);
  const year = +env.YEAR;
  if (y > year) return 24;
  if (y < year) return 0;
  return m === 12 ? Math.min(d, 24) : 0;
}

// Tab icon: a drawn tree with a star, inlined as a data URI.
const FAVICON = "data:image/svg+xml," + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">` +
  `<rect x="14" y="25" width="4" height="6" fill="#7a4a24"/>` +
  `<path d="M16 5 27 26H5z" fill="#2e7d4f"/><path d="M16 5 24 18H8z" fill="#3d9a63"/>` +
  `<path d="m16 1 1.4 3h3.1l-2.5 2 1 3.1L16 7.3l-3 1.8 1-3.1-2.5-2h3.1z" fill="#f2c14e"/></svg>`);

const enc = new TextEncoder();
function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || !b) return false;
  const x = enc.encode(a), y = enc.encode(b);
  return x.byteLength === y.byteLength && crypto.subtle.timingSafeEqual(x, y);
}

function cookieValue(req, name) {
  for (const part of (req.headers.get("Cookie") || "").split(/;\s*/)) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i) === name) return part.slice(i + 1);
  }
  return null;
}

// Doors this browser has opened, as a bitmask (bit n = door n), kept in the
// "opened" cookie. It is only a display hint, so a bad value just means none.
const ALL_DOORS = ((1 << 24) - 1) << 1;
function openedDoors(req) {
  const v = Number(cookieValue(req, "opened"));
  return Number.isSafeInteger(v) ? v & ALL_DOORS : 0;
}
const openedCookie = mask =>
  `opened=${mask}; Path=/; Max-Age=${COOKIE_MAX_AGE}; HttpOnly; Secure; SameSite=Lax`;

const esc = s => s.replace(/[&<>"']/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const text = (body, status) => new Response(body, {
  status, headers: { "Content-Type": "text/plain; charset=utf-8" },
});

// Falling snow that settles into a bank at the bottom. Grid page only.
const SNOW = `<canvas id="snow" aria-hidden="true"></canvas>
<script>
if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
  const c = document.getElementById("snow"), x = c.getContext("2d");
  const COL = 4,      // px per pile column
        CAP = 50,     // max pile height in px...
        FRAC = 0.06,  // ...or this fraction of the viewport height, whichever is lower
        GAIN = 8,     // how much snow one flake adds (higher = fills faster)
        WIDTH = 4,    // width of the mound a flake leaves, in columns (higher = smoother)
        SPREAD = Array.from({ length: 6 * WIDTH + 1 }, (_, i) => i - 3 * WIDTH)
          .map(k => [k, Math.exp(-((k / WIDTH) ** 2))]);  // soft bump where a flake lands
  const SPREAD_SUM = SPREAD.reduce((s, [, wt]) => s + wt, 0);
  let w, h, flakes = [], pile = [], cap = [];
  const size = () => {
    const r = devicePixelRatio || 1;
    w = innerWidth; h = innerHeight;
    c.width = w * r; c.height = h * r; x.setTransform(r, 0, 0, r, 0, 0);
    const n = Math.min(120, Math.round(w * h / 9000));
    while (flakes.length < n) flakes.push({ x: Math.random() * w, y: Math.random() * h,
      r: 1 + Math.random() * 2, p: Math.random() * 6.28 });
    flakes.length = n;
    // Pile: keep it across height changes (phone URL bar), resample on width changes.
    const cols = Math.ceil(w / COL) + 1, max = Math.min(CAP, h * FRAC), old = pile;
    pile = Array.from({ length: cols }, (_, i) => old.length ? old[Math.floor(i * old.length / cols)] : 0);
    cap = pile.map((_, i) => max * (0.8 + 0.2 * Math.sin(i * COL / 90)));
    pile = pile.map((v, i) => Math.min(v, cap[i]));
  };
  const col = fx => Math.max(0, Math.min(pile.length - 1, Math.round(fx / COL)));
  const land = f => {
    const i = col(f.x), a = Math.PI * f.r * f.r * GAIN / COL;
    for (const [k, wt] of SPREAD) {
      const j = i + k;
      // Add less as a column nears its cap, so the bank eases into the limit with no kink.
      if (pile[j] !== undefined) pile[j] += a * wt / SPREAD_SUM * (1 - pile[j] / cap[j]);
    }
  };
  size(); addEventListener("resize", size);
  (function tick(t) {
    x.clearRect(0, 0, w, h); x.fillStyle = "rgba(255,255,255,.8)"; x.beginPath();
    for (const f of flakes) {
      f.y += f.r * 0.4; f.x += Math.sin(t / 1500 + f.p) * 0.3;
      if (f.y + f.r >= h - pile[col(f.x)]) { land(f); f.y = -3; f.x = Math.random() * w; }
      x.moveTo(f.x, f.y); x.arc(f.x, f.y, f.r, 0, 6.28);
    }
    x.fill();
    // Outline: curve through the midpoints between columns, so there are no corners.
    x.fillStyle = "rgba(255,255,255,.9)"; x.beginPath(); x.moveTo(0, h); x.lineTo(0, h - pile[0]);
    for (let i = 1; i < pile.length; i++)
      x.quadraticCurveTo((i - 1) * COL, h - pile[i - 1],
        (i - 0.5) * COL, h - (pile[i - 1] + pile[i]) / 2);
    x.lineTo((pile.length - 1) * COL, h - pile[pile.length - 1]);
    x.lineTo(w, h); x.fill();
    requestAnimationFrame(tick);
  })(0);
}
</script>`;

// Tell the server the browser's time zone; reload once if the page was
// rendered for a different one.
const TZ_SYNC = tz => `<script>
(() => {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (!tz || tz === ${JSON.stringify(tz).replace(/</g, "\\u003c")}) return;
  document.cookie = "tz=" + encodeURIComponent(tz) + "; Path=/; Max-Age=${COOKIE_MAX_AGE}; SameSite=Lax; Secure";
  if (!sessionStorage.getItem("tz-reloaded")) { sessionStorage.setItem("tz-reloaded", 1); location.reload(); }
})();
</script>`;

const page = (title, body, tz, extraHeaders = {}) => new Response(`<!doctype html>
<html lang="en"><head><meta charset="utf-8">${TZ_SYNC(tz)}
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${title}</title>
<link rel="icon" type="image/svg+xml" href="${FAVICON}">
<link rel="preload" href="${HEADING_FONT_PATH}" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="${DIGITS_FONT_PATH}" as="font" type="font/woff2" crossorigin>
<style>
 @font-face{font-family:"Mountains of Christmas";font-weight:700;font-display:swap;
   src:url(${HEADING_FONT_PATH}) format("woff2")}
 @font-face{font-family:Fredoka;font-weight:700;font-display:swap;unicode-range:U+30-39;
   src:url(${DIGITS_FONT_PATH}) format("woff2")}
 h1{font-family:"Mountains of Christmas",system-ui;font-size:2.4rem;margin:.5rem 0 1rem}
 body{font-family:system-ui;background:#1d3b2a;color:#fff8e7;margin:0;padding:1rem;text-align:center}
 .grid{display:grid;grid-template-columns:repeat(5,1fr);gap:.6rem;max-width:600px;margin:auto}
 /* A door: perforated edge (dashed ::before), light top edge, shadow underneath.
    --bg/--fg colour the closed door; --hi is the edge and number once it is opened. */
 .d{position:relative;aspect-ratio:1;display:grid;place-items:center;font-family:Fredoka,system-ui;
    font-size:1.6rem;font-weight:700;border-radius:10px;text-decoration:none;
    background:var(--bg);color:var(--fg);
    box-shadow:inset 0 2px 0 rgba(255,255,255,.18),inset 0 -4px 0 rgba(0,0,0,.22),0 3px 6px rgba(0,0,0,.35)}
 .d::before{content:"";position:absolute;inset:6px;border:2px dashed currentColor;border-radius:6px;
    opacity:.4;pointer-events:none}
 .c0{--bg:#9e2a2b;--fg:#fff8e7;--hi:#e86a66}
 .c1{--bg:#2f7a4d;--fg:#fff8e7;--hi:#6cc890}
 .c2{--bg:#f3e6c8;--fg:#9e2a2b;--hi:#f3e6c8}
 .d24{--bg:#e0a92e;--fg:#4a2a0a;--hi:#f2c14e}
 .d.d24{grid-column:span 2;aspect-ratio:auto;gap:.3rem;grid-auto-flow:column;place-content:center}
 .d24 .star{font-size:1.3rem}
 /* Locked: the closed door, darkened and flat. */
 .d.locked{filter:brightness(.6) saturate(.75);box-shadow:none}
 /* Opened: an empty, recessed frame in the door's colour. */
 .d.opened{background:#14291d;color:var(--hi);box-shadow:inset 0 3px 8px rgba(0,0,0,.6)}
 .d.opened::before{opacity:.55}
 .d.new{animation:wobble 2.4s ease-in-out infinite}
 @keyframes wobble{0%,60%,100%{transform:rotate(0)}10%{transform:rotate(-7deg)}
   20%{transform:rotate(6deg)}30%{transform:rotate(-4deg)}40%{transform:rotate(2deg)}}
 @media (prefers-reduced-motion:reduce){.d.new{animation:none}}
 img{display:block;max-width:100%;margin:0 auto 1rem;border-radius:10px}
 p{white-space:pre-wrap;max-width:600px;margin:1rem auto;text-align:left;line-height:1.5}
 a{color:#f2c14e}
 nav{display:flex;justify-content:space-between;align-items:center;max-width:600px;margin:1rem auto}
 nav .btn{min-width:5.5rem;padding:.5rem .8rem;border-radius:8px;background:#9e2a2b;color:#fff8e7;
    text-decoration:none;font-weight:600;box-shadow:inset 0 -3px 0 rgba(0,0,0,.22)}
 nav .btn.off{visibility:hidden}
 nav .btn.home{min-width:0;display:grid;place-items:center;padding:.45rem .7rem}
 #snow{position:fixed;inset:0;width:100%;height:100%;pointer-events:none}
</style></head><body>${body}</body></html>`, {
  headers: {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
    ...extraHeaders,
  },
});

// A house outline, drawn in the text colour.
const HOME_ICON = `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none"
  stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
  <path d="M3 11 12 3l9 8"/><path d="M5 9.5V21h5v-6h4v6h5V9.5"/></svg>`;

// Links to the neighbouring doors that are open now; a missing one keeps its
// space, so the home button stays centred.
const doorNav = (n, open) => {
  const link = (d, label) => d >= 1 && d <= open
    ? `<a class="btn" href="/door/${d}">${label}</a>`
    : `<span class="btn off" aria-hidden="true">${label}</span>`;
  return `<nav>${link(n - 1, `← ${n - 1}`)}<a class="btn home" href="/" aria-label="All doors">${HOME_ICON}</a>${link(n + 1, `${n + 1} →`)}</nav>`;
};

export default {
  async fetch(req, env) {
    const url = new URL(req.url);

    // Fonts are public, so they need no secret.
    if (Object.hasOwn(FONTS, url.pathname)) return new Response(FONTS[url.pathname], { headers: {
      "Content-Type": "font/woff2",
      "Cache-Control": "public, max-age=31536000, immutable",
    }});

    // Entry link: /?k=SECRET -> set cookie, redirect to a clean URL.
    const k = url.searchParams.get("k");
    if (k !== null) {
      if (!safeEqual(k, env.SECRET)) return text("Wrong link", 403);
      return new Response(null, { status: 302, headers: {
        Location: "/",
        "Set-Cookie": `k=${env.SECRET}; Path=/; Max-Age=${COOKIE_MAX_AGE}; HttpOnly; Secure; SameSite=Lax`,
      }});
    }
    if (!safeEqual(cookieValue(req, "k"), env.SECRET))
      return text("Ask the family for the link 🎄", 403);

    const tz = viewerTimeZone(req);
    const open = unlocked(env, tz);
    const opened = openedDoors(req);

    if (url.pathname === "/") {
      // Colours rotate by grid cell (door 24 is two cells wide), so no two
      // touching doors match on the 5-column grid. Door 24 is always gold.
      // Available doors not yet opened wobble roughly in step, each up to 0.2s off.
      const doors = ORDER.map((n, i) => {
        const cell = i > ORDER.indexOf(24) ? i + 1 : i;
        const look = n === 24 ? "d24" : `c${cell % 3}`;
        const label = n === 24 ? `${n}<span class="star" aria-hidden="true">⭐</span>` : n;
        if (n > open) return `<div class="d ${look} locked">${label}</div>`;
        if (opened & (1 << n)) return `<a class="d ${look} opened" href="/door/${n}">${label}</a>`;
        const delay = (Math.random() * 0.2).toFixed(2);
        return `<a class="d ${look} new" href="/door/${n}" style="animation-delay:-${delay}s">${label}</a>`;
      }).join("");
      return page("Advent", `<h1>🎄 Advent ${esc(env.YEAR)}</h1><div class="grid">${doors}</div>${SNOW}`, tz);
    }

    const m = url.pathname.match(/^\/(door|img)\/(\d{1,2})$/);
    const n = m ? +m[2] : 0;
    if (n < 1 || n > 24) return text("Not found", 404);
    if (n > open) return text("No peeking! 👀", 403);

    if (m[1] === "img") {
      const obj = await env.BUCKET.get(`doors/${n}.img`);
      if (!obj) return text("Not yet", 404);
      const type = obj.httpMetadata?.contentType;
      return new Response(obj.body, { headers: {
        "Content-Type": IMAGE_TYPES.includes(type) ? type : "image/jpeg",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=300",
        ETag: obj.httpEtag,
      }});
    }

    const [txt, img] = await Promise.all([
      env.BUCKET.get(`doors/${n}.txt`),
      env.BUCKET.head(`doors/${n}.img`),
    ]);
    const body = txt ? esc(await txt.text()) : "Still being wrapped… check back later 🎁";
    return page(`Door ${n}`, `<h1>Door ${n}</h1>
      <p>${body}</p>
      ${img ? `<img src="/img/${n}?v=${img.etag}" alt="">` : ""}
      ${doorNav(n, open)}`, tz,
      // Mark the door opened only once it has content to see.
      (txt || img) && !(opened & (1 << n)) ? { "Set-Cookie": openedCookie(opened | (1 << n)) } : {});
  },
};
