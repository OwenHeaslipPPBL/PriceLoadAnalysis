// functions/_middleware.js  (2026-12-01, PLATFORM section 6 fail-closed guard)
// Runs on EVERY request to this Pages project: the page, its icons and /api/*.
//
// Cloudflare Access fronts priceloadanalysis.pages.dev and *.priceloadanalysis.pages.dev. This is the second lock, for the
// day an Access application is removed, loosened or misses a hostname: no VALID Access sign-in for this site = no content.
// Stronger than the copies on the other dashboards (they only look for the Cf-Access-* headers, which can be forged where
// Access does not front): the token is VERIFIED by accessUser() in api/data.js - signature against the team's published
// keys, issuer, audience = this site's Access application, expiry, a user e-mail.
//
// Audiences: ACCESS_AUD (the production application, already set for /api/data) and, only if set, ACCESS_AUD_PREVIEW (the
// *.priceloadanalysis.pages.dev application). Without ACCESS_AUD_PREVIEW the per-deployment URLs answer 403 = the guard
// doing its job; the dashboard itself is the production address.
// Local dev (wrangler pages dev on localhost) is exempt.
// Undo: delete this file, commit, push (Cloudflare redeploys in ~1 minute).

import { accessUser } from "./api/data.js";

function refuse(status, why) {
  return new Response(
    "Forbidden - this dashboard is only available through its sign-in address (" + why + ").",
    { status: status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } }
  );
}

export async function onRequest(context) {
  const { request, env, next } = context;
  const host = new URL(request.url).hostname;
  if (host === "localhost" || host === "127.0.0.1") return next();

  let who = await accessUser(request, env);
  // 12/01 (LEAD AGENT review): the preview application's audience counts ONLY on a per-deployment host
  // (<id>.<project>.pages.dev), never on the production address, so loosening the preview app cannot open production.
  const perDeployment = /^[^.]+\.[^.]+\.pages\.dev$/i.test(host);
  if (!who.email && perDeployment && env.ACCESS_AUD_PREVIEW && who.status === 403 && who.error === "not this application") {
    who = await accessUser(request, Object.assign({}, env, { ACCESS_AUD: env.ACCESS_AUD_PREVIEW }));
  }
  if (who.email) {
    const res = await next();
    if (res.status === 101 || res.webSocket) return res;   // the presence WebSocket goes back untouched
    // "x-pp-guard: verified" = this guard ran and passed (lets a check see the guard is live; Access hides it otherwise)
    const out = new Response(res.body, res);
    out.headers.set("x-pp-guard", "verified");
    return out;
  }
  return refuse(who.status === 503 ? 503 : 403, who.error || "not signed in");
}
