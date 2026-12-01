// functions/api/approve/[[path]].js  (2026-12-01, Owen: "lets build the approval page sign in now")
// Fare changes sent from the dashboard, signed in with Microsoft, instead of the typed approval password.
//
//   /api/approve/submit | submit_market | submit_ladder | submit_mileage | cancel      writes (POST): signed, see below
//   /api/approve/preview | preview_market | preview_ladder | preview_mileage | live_fare | progress | status | log
//                                                                                        read-only: passed through as they are
//
// A write: the viewer's Cloudflare Access token is verified (accessUser, also done for every request by _middleware.js),
// any "password" in the body is dropped, and the request is SIGNED for the approval server on PPSTATS-PC:
// HMAC-SHA256(APPROVAL_SIGNING_KEY, "POST\n/<route>\n<unix time>\n<e-mail>\n<sha256 hex of the body>") in X-PP-Sig, with
// X-PP-Ts + X-PP-Approver. The server checks the signature, that it is under 5 minutes old, and that the e-mail is on its
// approver list (FareApproval/server_config.json "approvers"); everyone else signed in to the dashboard can look, not send.
// Env: APPROVAL_SIGNING_KEY (SECRET, the same key as the server's Credential Manager entry ppb-approval / dashboard-signing),
// optional APPROVAL_UPSTREAM (default the approval Worker).

import { accessUser } from "../data.js";

const WRITE = new Set(["submit", "submit_market", "submit_ladder", "submit_mileage", "cancel", "check_signin"]);   // check_signin = signed, writes nothing
const READ = new Set(["preview", "preview_market", "preview_ladder", "preview_mileage", "live_fare", "progress", "status", "log"]);
const UPSTREAM = "https://ppb-approval.owen-0db.workers.dev";

function json(obj, status) {
  return new Response(JSON.stringify(obj), { status: status || 200, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
}

function hex(buf) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function signRequest(key, method, path, ts, who, bodyBytes) {
  const bodyHash = hex(await crypto.subtle.digest("SHA-256", bodyBytes));
  const msg = [method, path, ts, who, bodyHash].join("\n");
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(msg)));
}

function passBack(r) {
  return new Response(r.body, {
    status: r.status,
    headers: { "Content-Type": r.headers.get("Content-Type") || "application/json", "Cache-Control": "no-store" },
  });
}

export async function onRequest({ request, env, params }) {
  const route = (params.path || []).join("/");
  if (request.method === "OPTIONS") return new Response(null, { status: 204 });
  if (!WRITE.has(route) && !READ.has(route)) return json({ ok: false, error: "No such approval route." }, 404);
  const target = (env.APPROVAL_UPSTREAM || UPSTREAM).replace(/\/+$/, "") + "/" + route + new URL(request.url).search;

  try {
    if (READ.has(route)) {
      const init = { method: request.method, headers: { "Content-Type": request.headers.get("Content-Type") || "application/json" } };
      if (request.method !== "GET" && request.method !== "HEAD") init.body = await request.arrayBuffer();
      return passBack(await fetch(target, init));
    }
    if (request.method !== "POST") return json({ ok: false, error: "Send with POST." }, 405);
    const who = await accessUser(request, env);
    if (!who.email) return json({ ok: false, error: "Sign in to the dashboard first (" + who.error + ")." }, who.status || 401);
    if (!env.APPROVAL_SIGNING_KEY) return json({ ok: false, error: "Sending from the dashboard is not set up yet (no signing key)." }, 503);
    let data;
    try {
      data = JSON.parse((await request.text()) || "{}");
    } catch (e) {
      return json({ ok: false, error: "That request was not readable." }, 400);
    }
    if (!data || typeof data !== "object" || Array.isArray(data)) return json({ ok: false, error: "That request was not readable." }, 400);
    delete data.password;
    const body = new TextEncoder().encode(JSON.stringify(data));
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = await signRequest(env.APPROVAL_SIGNING_KEY, "POST", "/" + route, ts, who.email, body);
    const r = await fetch(target, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-PP-Ts": ts, "X-PP-Approver": who.email, "X-PP-Sig": sig },
      body,
    });
    return passBack(r);
  } catch (e) {
    return json({ ok: false, error: "The approval server did not answer. Some rows may have saved: tell Claude to check the change log before sending again.", detail: String(e) }, 502);
  }
}
