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

const page = (title, body, tz) => new Response(`<!doctype html>
<html lang="en"><head><meta charset="utf-8">${TZ_SYNC(tz)}
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${title}</title>
<style>
 body{font-family:system-ui;background:#1d3b2a;color:#fff8e7;margin:0;padding:1rem;text-align:center}
 .grid{display:grid;grid-template-columns:repeat(4,1fr);gap:.6rem;max-width:520px;margin:auto}
 .d{aspect-ratio:1;display:grid;place-items:center;font-size:1.6rem;font-weight:700;
    border-radius:10px;text-decoration:none;color:inherit;background:#9e2a2b}
 .d.locked{background:#2f5a40;opacity:.6}
 img{max-width:100%;border-radius:10px}
 p{white-space:pre-wrap;max-width:600px;margin:1rem auto;text-align:left;line-height:1.5}
 a{color:#f2c14e}
 #snow{position:fixed;inset:0;width:100%;height:100%;pointer-events:none}
</style></head><body>${body}</body></html>`, {
  headers: {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
  },
});

export default {
  async fetch(req, env) {
    const url = new URL(req.url);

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

    if (url.pathname === "/") {
      const doors = ORDER.map(n => n <= open
        ? `<a class="d" href="/door/${n}">${n}</a>`
        : `<div class="d locked">${n}</div>`).join("");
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
      ${img ? `<img src="/img/${n}?v=${img.etag}" alt="">` : ""}
      <p>${body}</p><a href="/">← all doors</a>`, tz);
  },
};
