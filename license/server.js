// Camra_Geogssr license server — zero dependencies, Node 18+
// Google OAuth sign-in, HWID-bound licenses, free tier, Stripe checkout.

const http = require("node:http");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

// ---------------------------------------------------------------- config ---
const CFG = {
  port: Number(process.env.PORT || 8787),
  baseUrl: process.env.BASE_URL || "http://localhost:8787",
  jwtSecret: process.env.JWT_SECRET || "dev-only-change-this-secret",
  googleClientId: process.env.GOOGLE_CLIENT_ID || "",
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
  stripeSecret: process.env.STRIPE_SECRET_KEY || "",
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET || "",
  adminSecret: process.env.ADMIN_SECRET || "",
  freeGuesses: Number(process.env.FREE_GUESSES || 3),
  sessionTtl: Number(process.env.SESSION_TTL_DAYS || 30) * 86400,
  dataFile: process.env.DATA_FILE || path.join(__dirname, "data.json"),
  allowedOrigin: process.env.ALLOWED_ORIGIN || "*"
};

// Prices in cents (EUR). Adjust freely.
const PLAN_PRICES = {
  monthly: 499,
  yearly: 2999,
  lifetime: 4999
};
const PLAN_DAYS = { monthly: 31, yearly: 366, lifetime: 0 };

// ----------------------------------------------------------------- store ---
let db = { users: {}, licenses: {}, keys: {}, oauthState: {} };

function load() {
  try {
    const raw = fs.readFileSync(CFG.dataFile, "utf8");
    const parsed = JSON.parse(raw);
    db = {
      users: parsed.users || {},
      licenses: parsed.licenses || {},
      keys: parsed.keys || {},
      oauthState: parsed.oauthState || {}
    };
  } catch (e) {
    db = { users: {}, licenses: {}, keys: {}, oauthState: {} };
  }
}

function save() {
  const tmp = CFG.dataFile + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), "utf8");
  fs.renameSync(tmp, CFG.dataFile);
}

// Purge expired OAuth states (10 min TTL) on every save cycle.
function purgeStates() {
  const cutoff = Date.now() - 10 * 60 * 1000;
  for (const k of Object.keys(db.oauthState)) {
    if (db.oauthState[k].at < cutoff) delete db.oauthState[k];
  }
}

// ------------------------------------------------------------------- jwt ---
const b64u = (v) => Buffer.from(v).toString("base64url");

function signJwt(payload, ttlSec) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64u(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64u(JSON.stringify(Object.assign({}, payload, { iat: now, exp: now + ttlSec })));
  const sig = crypto.createHmac("sha256", CFG.jwtSecret).update(head + "." + body).digest("base64url");
  return head + "." + body + "." + sig;
}

function verifyJwt(token) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const expected = crypto.createHmac("sha256", CFG.jwtSecret).update(parts[0] + "." + parts[1]).digest("base64url");
  const a = Buffer.from(parts[2]);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return null;
  if (!crypto.timingSafeEqual(a, b)) return null;
  try {
    const body = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    if (body.exp && body.exp < Math.floor(Date.now() / 1000)) return null;
    return body;
  } catch (e) {
    return null;
  }
}

// --------------------------------------------------------------- helpers ---
function send(res, code, obj, extraHeaders) {
  const body = JSON.stringify(obj);
  res.writeHead(code, Object.assign({
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Access-Control-Allow-Origin": CFG.allowedOrigin,
    "Access-Control-Allow-Headers": "Content-Type, X-Admin-Secret",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS"
  }, extraHeaders || {}));
  res.end(body);
}

function redirect(res, location) {
  res.writeHead(302, { Location: location });
  res.end();
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
  });
}

function parseJson(buf) {
  try {
    return JSON.parse(buf.toString("utf8") || "{}");
  } catch (e) {
    return null;
  }
}

function ensureLicense(hwid, sub) {
  if (!db.licenses[hwid]) {
    db.licenses[hwid] = {
      hwid: hwid,
      user: sub,
      plan: "free",
      remaining: CFG.freeGuesses,
      used: 0,
      created: Date.now(),
      expires: 0,
      key: ""
    };
  }
  return db.licenses[hwid];
}

function newKey(plan, days) {
  const key = crypto.randomBytes(8).toString("hex").toUpperCase().match(/.{1,4}/g).join("-");
  const expires = days > 0 ? Date.now() + days * 86400 * 1000 : 0;
  db.keys[key] = { plan: plan, expires: expires, created: Date.now(), boundTo: "" };
  return db.keys[key];
}

// --------------------------------------------------------------- oauth -----
function handleAuthStart(res, url) {
  const target = url.searchParams.get("redirect") || "";
  const hwid = url.searchParams.get("hwid") || "";
  if (!target) return send(res, 400, { error: "missing redirect" });
  if (!CFG.googleClientId) return send(res, 500, { error: "GOOGLE_CLIENT_ID not configured" });

  const state = crypto.randomBytes(16).toString("hex");
  db.oauthState[state] = { redirect: target, hwid: hwid, at: Date.now() };
  purgeStates();
  save();

  const g = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  g.searchParams.set("client_id", CFG.googleClientId);
  g.searchParams.set("redirect_uri", CFG.baseUrl + "/auth/google/callback");
  g.searchParams.set("response_type", "code");
  g.searchParams.set("scope", "openid email profile");
  g.searchParams.set("state", state);
  g.searchParams.set("access_type", "offline");
  g.searchParams.set("prompt", "select_account");
  redirect(res, g.toString());
}

async function handleAuthCallback(res, url) {
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const rec = db.oauthState[state];
  if (!rec) return send(res, 400, { error: "invalid or expired state" });
  delete db.oauthState[state];
  save();
  if (!code) return send(res, 400, { error: "missing code" });

  let prof;
  try {
    const tokRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code: code,
        client_id: CFG.googleClientId,
        client_secret: CFG.googleClientSecret,
        redirect_uri: CFG.baseUrl + "/auth/google/callback",
        grant_type: "authorization_code"
      }).toString()
    });
    const tok = await tokRes.json();
    if (!tok.access_token) {
      return send(res, 502, { error: "google token exchange failed", detail: tok.error_description || tok.error || "" });
    }
    const profRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { Authorization: "Bearer " + tok.access_token }
    });
    prof = await profRes.json();
  } catch (e) {
    return send(res, 502, { error: "google unreachable" });
  }

  if (!prof || !prof.sub) return send(res, 502, { error: "no google profile" });

  if (!db.users[prof.sub]) {
    db.users[prof.sub] = {
      sub: prof.sub,
      email: prof.email || "",
      name: prof.name || "",
      created: Date.now()
    };
  }

  const hwid = rec.hwid;
  if (hwid) ensureLicense(hwid, prof.sub);
  save();

  const session = signJwt({ sub: prof.sub, hwid: hwid }, CFG.sessionTtl);
  const back = new URL(rec.redirect);
  back.searchParams.set("session", session);
  back.searchParams.set("hwid", hwid);
  redirect(res, back.toString());
}

// ------------------------------------------------------------- license -----
function handleStatus(res, body) {
  const s = verifyJwt(body.session);
  if (!s) return send(res, 401, { error: "invalid session" });
  const hwid = s.hwid || body.hwid || "";
  if (!hwid) return send(res, 400, { error: "no hwid" });
  const lic = ensureLicense(hwid, s.sub);
  save();
  send(res, 200, {
    plan: lic.plan,
    remaining: lic.remaining,
    used: lic.used,
    expires: lic.expires,
    free: CFG.freeGuesses,
    email: (db.users[s.sub] && db.users[s.sub].email) || ""
  });
}

function handleConsume(res, body) {
  const s = verifyJwt(body.session);
  if (!s) return send(res, 401, { error: "invalid session" });
  const hwid = s.hwid || body.hwid || "";
  if (!hwid) return send(res, 400, { error: "no hwid" });
  const lic = ensureLicense(hwid, s.sub);

  if (lic.user !== s.sub) return send(res, 403, { error: "license belongs to another account" });

  // Expire a paid plan that ran out.
  if (lic.plan !== "free" && lic.expires && lic.expires < Date.now()) {
    lic.plan = "free";
    lic.remaining = 0;
  }

  if (lic.plan === "free") {
    if (lic.remaining <= 0) {
      save();
      return send(res, 402, { ok: false, remaining: 0, plan: "free", error: "free limit reached" });
    }
    lic.remaining -= 1;
  }

  lic.used += 1;
  save();
  send(res, 200, { ok: true, remaining: lic.remaining, plan: lic.plan });
}

function handleActivate(res, body) {
  const s = verifyJwt(body.session);
  if (!s) return send(res, 401, { error: "invalid session" });
  const hwid = s.hwid || body.hwid || "";
  const key = String(body.key || "").trim().toUpperCase();
  if (!hwid) return send(res, 400, { error: "no hwid" });
  if (!key) return send(res, 400, { error: "no key" });

  const k = db.keys[key];
  if (!k) return send(res, 404, { error: "unknown key" });
  if (k.boundTo && k.boundTo !== hwid) return send(res, 409, { error: "key already bound to another device" });

  k.boundTo = hwid;
  const lic = ensureLicense(hwid, s.sub);
  lic.plan = k.plan;
  lic.expires = k.expires;
  lic.remaining = -1;
  lic.key = key;
  save();
  send(res, 200, { ok: true, plan: lic.plan, expires: lic.expires });
}

// -------------------------------------------------------------- stripe -----
async function handleCheckout(res, body) {
  const s = verifyJwt(body.session);
  if (!s) return send(res, 401, { error: "invalid session" });
  const plan = String(body.plan || "monthly");
  const amount = PLAN_PRICES[plan];
  if (!amount) return send(res, 400, { error: "unknown plan" });
  if (!CFG.stripeSecret) return send(res, 500, { error: "STRIPE_SECRET_KEY not configured" });

  const params = new URLSearchParams();
  params.set("mode", plan === "lifetime" ? "payment" : "subscription");
  params.set("success_url", CFG.baseUrl + "/stripe/ok");
  params.set("cancel_url", CFG.baseUrl + "/stripe/cancel");
  params.set("client_reference_id", s.hwid || "");
  params.set("customer_email", (db.users[s.sub] && db.users[s.sub].email) || "");
  params.set("line_items[0][quantity]", "1");
  params.set("line_items[0][price_data][currency]", "eur");
  params.set("line_items[0][price_data][unit_amount]", String(amount));
  params.set("line_items[0][price_data][product_data][name]", "Camra_Geogssr " + plan);
  if (plan !== "lifetime") {
    params.set("line_items[0][price_data][recurring][interval]", plan === "yearly" ? "year" : "month");
  }

  try {
    const r = await fetch("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + CFG.stripeSecret,
        "Content-Type": "application/x-www-form-urlencoded"
      },
      body: params.toString()
    });
    const j = await r.json();
    if (!j.url) return send(res, 502, { error: "stripe error", detail: (j.error && j.error.message) || "" });
    send(res, 200, { url: j.url });
  } catch (e) {
    send(res, 502, { error: "stripe unreachable" });
  }
}

function verifyStripe(raw, header) {
  if (!CFG.stripeWebhookSecret) return false;
  const parts = String(header || "").split(",").reduce((acc, p) => {
    const i = p.indexOf("=");
    if (i > 0) acc[p.slice(0, i).trim()] = p.slice(i + 1).trim();
    return acc;
  }, {});
  if (!parts.t || !parts.v1) return false;
  const expected = crypto.createHmac("sha256", CFG.stripeWebhookSecret)
    .update(parts.t + "." + raw.toString("utf8"))
    .digest("hex");
  const a = Buffer.from(parts.v1);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

async function handleStripeWebhook(req, res, raw) {
  if (!verifyStripe(raw, req.headers["stripe-signature"])) {
    return send(res, 400, { error: "bad signature" });
  }
  const evt = parseJson(raw);
  if (!evt || !evt.type) return send(res, 400, { error: "bad payload" });

  if (evt.type === "checkout.session.completed" || evt.type === "invoice.payment_succeeded") {
    const obj = (evt.data && evt.data.object) || {};
    const hwid = obj.client_reference_id || "";
    const plan = obj.mode === "payment" ? "lifetime" : "monthly";
    const k = newKey(plan, PLAN_DAYS[plan] || 31);
    if (hwid) k.boundTo = hwid;
    save();

    // If the HWID is known, upgrade it right away.
    if (hwid && db.licenses[hwid]) {
      db.licenses[hwid].plan = k.plan;
      db.licenses[hwid].expires = k.expires;
      db.licenses[hwid].remaining = -1;
      db.licenses[hwid].key = Object.keys(db.keys).find((x) => db.keys[x] === k) || "";
      save();
    }
  }

  send(res, 200, { received: true });
}

// ---------------------------------------------------------------- admin ----
function handleAdminKey(req, res, body) {
  if (!CFG.adminSecret) return send(res, 503, { error: "ADMIN_SECRET not configured" });
  if (req.headers["x-admin-secret"] !== CFG.adminSecret) return send(res, 403, { error: "forbidden" });
  const plan = String(body.plan || "lifetime");
  const days = PLAN_DAYS[plan] != null ? PLAN_DAYS[plan] : 31;
  const k = newKey(plan, days);
  save();
  const key = Object.keys(db.keys).find((x) => db.keys[x] === k);
  send(res, 200, { key: key, plan: k.plan, expires: k.expires });
}

// --------------------------------------------------------------- router ----
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, CFG.baseUrl);
  const p = url.pathname;

  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": CFG.allowedOrigin,
      "Access-Control-Allow-Headers": "Content-Type, X-Admin-Secret",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS"
    });
    return res.end();
  }

  try {
    if (req.method === "GET" && p === "/health") {
      return send(res, 200, { ok: true, free: CFG.freeGuesses, plans: Object.keys(PLAN_PRICES) });
    }
    if (req.method === "GET" && p === "/auth/google/start") {
      return handleAuthStart(res, url);
    }
    if (req.method === "GET" && p === "/auth/google/callback") {
      return await handleAuthCallback(res, url);
    }
    if (req.method === "GET" && p === "/stripe/ok") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end("<html><body style='font-family:sans-serif;background:#14161a;color:#7fd1a0;display:flex;align-items:center;justify-content:center;height:100vh;margin:0'><div style='text-align:center'><h2>Payment received</h2><p>Return to the extension and click Refresh.</p></div></body></html>");
    }
    if (req.method === "GET" && p === "/stripe/cancel") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end("<html><body style='font-family:sans-serif;background:#14161a;color:#e8e8e8;display:flex;align-items:center;justify-content:center;height:100vh;margin:0'><div style='text-align:center'><h2>Checkout cancelled</h2></div></body></html>");
    }

    if (req.method === "POST") {
      const raw = await readBody(req);

      if (p === "/stripe/webhook") {
        return await handleStripeWebhook(req, res, raw);
      }

      const body = parseJson(raw);
      if (!body) return send(res, 400, { error: "invalid json" });

      if (p === "/license/status") return handleStatus(res, body);
      if (p === "/license/consume") return handleConsume(res, body);
      if (p === "/license/activate") return handleActivate(res, body);
      if (p === "/stripe/checkout") return await handleCheckout(res, body);
      if (p === "/admin/key") return handleAdminKey(req, res, body);
    }

    send(res, 404, { error: "not found" });
  } catch (e) {
    send(res, 500, { error: "server error", detail: String(e && e.message) });
  }
});

load();
server.listen(CFG.port, () => {
  console.log("Camra_Geogssr license server");
  console.log("  port        : " + CFG.port);
  console.log("  base url    : " + CFG.baseUrl);
  console.log("  free guesses: " + CFG.freeGuesses);
  console.log("  data file   : " + CFG.dataFile);
  console.log("  google      : " + (CFG.googleClientId ? "configured" : "MISSING"));
  console.log("  stripe      : " + (CFG.stripeSecret ? "configured" : "MISSING"));
  console.log("  admin secret: " + (CFG.adminSecret ? "configured" : "MISSING"));
});
