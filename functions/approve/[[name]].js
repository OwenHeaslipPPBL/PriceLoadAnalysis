// functions/approve/[[name]].js  (2026-12-01, Owen: "lets build the approval page sign in now")
// The approval pages (price changes, ladders, market fares, mileage), served FROM the dashboard so they carry the viewer's
// Microsoft sign-in: their sends go to /api/approve (same site), which signs them for the approval server. A page on the
// Desktop (file://) cannot carry the sign-in, so pages are published here instead.
//
//   GET /approve/             today's and recent pages, newest first (links)
//   GET /approve/<name>       one page
//
// Pages are written by Pricing/Scripts/publish_approval_page.py into the PRIVATE Supabase Storage bucket "pricing-page"
// under approve/<name>.html (the hourly data push only prunes its own <stamp>/ folders). Behind _middleware.js like every
// route: signed-in viewers only. Each page keeps its own guard (refuses to send on any day but its build day).

const BUCKET = "pricing-page";
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,120}$/;

function html(body, status) {
  return new Response(body, { status: status || 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

function esc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}

export async function onRequestGet({ env, params }) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY) return html("<p>Approval pages are not set up.</p>", 503);
  const base = env.SUPABASE_URL.replace(/\/+$/, "") + "/storage/v1/object/";
  const auth = { apikey: env.SUPABASE_SERVICE_KEY, Authorization: "Bearer " + env.SUPABASE_SERVICE_KEY };
  const name = (params.name || []).join("/").replace(/\.html$/, "");

  if (!name) {
    const r = await fetch(base + "list/" + BUCKET, {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ prefix: "approve/", limit: 40, sortBy: { column: "updated_at", order: "desc" } }),
    });
    const items = r.ok ? await r.json() : [];
    const rows = (Array.isArray(items) ? items : [])
      .filter((x) => x && x.name && x.name.endsWith(".html"))
      .map((x) => {
        const n = x.name.replace(/\.html$/, "");
        const t = x.updated_at ? new Date(x.updated_at).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";
        return '<li><a href="/approve/' + encodeURIComponent(n) + '">' + esc(n.replace(/_/g, " ")) + "</a> <span>" + esc(t) + "</span></li>";
      });
    return html('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Approval pages</title>'
      + '<style>body{font:15px system-ui,sans-serif;margin:24px 16px;max-width:760px}li{margin:8px 0}span{color:#666;font-size:13px;margin-left:8px}</style>'
      + "<h1>Approval pages</h1><p>Newest first. Each page sends only on the day it was built.</p><ul>" + (rows.join("") || "<li>None yet.</li>") + "</ul>");
  }
  if (!NAME_RE.test(name)) return html("<p>No such page.</p>", 404);
  const r = await fetch(base + BUCKET + "/approve/" + encodeURIComponent(name) + ".html?t=" + Date.now(), { headers: auth });
  if (!r.ok) return html("<p>No such page. <a href=\"/approve/\">All approval pages</a></p>", r.status === 400 || r.status === 404 ? 404 : 502);
  return html(await r.text());
}
