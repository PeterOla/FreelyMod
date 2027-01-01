import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";

const root = "https://api.measuredtake.com/v1/saykite/sign-in/google/";
const unavailable = "Google sign-in is unavailable. Try again or use your registered email.";
const invalid = "Could not confirm your Google account. Start sign-in again.";

export type GoogleAccount = { email: string } & (
  { status: "linked"; code: string } | { status: "unlinked" | "verify_inbox" }
);

async function post(route: "start" | "finish", data: object, signal: AbortSignal) {
  const response = await fetch(root + route, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
    signal: AbortSignal.any([signal, AbortSignal.timeout(27000)]), cache: "no-store", redirect: "error",
  }).catch(() => { throw new Error(unavailable); });
  if (response.status === 429) throw new Error("Too many Google sign-in attempts. Please wait and try again.");
  if (response.status === 403) throw new Error(invalid);
  if (!response.ok) throw new Error(unavailable);
  const value = await response.json().catch(() => null);
  if (!value || typeof value !== "object") throw new Error(invalid);
  return value as Record<string, unknown>;
}

export async function signInWithGoogle(open: (url: string) => Promise<void>, cancel: AbortSignal): Promise<GoogleAccount> {
  const signal = AbortSignal.any([cancel, AbortSignal.timeout(300000)]);
  const state = randomBytes(32).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const server = createServer({ requestTimeout: 5000, headersTimeout: 4000, maxHeaderSize: 8192 });
  server.maxConnections = 8;
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening", { signal });
    const bound = server.address();
    if (!bound || typeof bound === "string") throw new Error(unavailable);
    const { port } = bound;
    const origin = "http://127.0.0.1:" + port;
    const { clientId, nonce } = await post("start", { challenge, port }, signal);
    if (typeof clientId !== "string" || !/^[a-zA-Z0-9-]+\.apps\.googleusercontent\.com$/.test(clientId)
        || typeof nonce !== "string" || !/^[a-zA-Z0-9_-]{43}$/.test(nonce)) throw new Error(invalid);
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.search = new URLSearchParams({
      client_id: clientId, redirect_uri: origin, response_type: "code", scope: "openid email",
      prompt: "select_account", access_type: "online", nonce, state,
      code_challenge: challenge, code_challenge_method: "S256",
    }).toString();
    const code = await new Promise<string>((resolve, reject) => {
      let used = false;
      const abort = () => reject(new Error("Sign-in stopped."));
      if (signal.aborted) return abort();
      signal.addEventListener("abort", abort, { once: true });
      server.on("request", (req, res) => {
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("Referrer-Policy", "no-referrer");
        res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Connection", "close");
        const query = new URLSearchParams((req.url ?? "").slice(2));
        if (used || req.method !== "GET" || req.headers.host !== "127.0.0.1:" + port
            || !req.url?.startsWith("/?") || query.getAll("state").length !== 1 || query.get("state") !== state) {
          res.writeHead(400).end("Invalid Saykite callback.");
          return;
        }
        used = true;
        signal.removeEventListener("abort", abort);
        const value = query.get("code");
        const ok = !query.has("error") && value && value.length <= 2048 && query.getAll("code").length === 1;
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end("<!doctype html><title>Saykite</title><h2>Saykite</h2><p>" +
          (ok ? "Return to Saykite to see your access status." : "Google sign-in cancelled.") +
          " You can close this tab.</p>");
        if (ok) resolve(value);
        else reject(new Error("Google sign-in cancelled."));
      });
      void open(url.href).catch(() => reject(new Error("Could not open your browser.")));
    });
    server.close();
    const { status, email, code: device } = await post("finish", { code, verifier, nonce, port }, signal);
    if (typeof email !== "string" || email.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(email)) throw new Error(invalid);
    if (status === "unlinked" || status === "verify_inbox") return { email, status };
    if (status !== "linked" || typeof device !== "string" || !/^sky_[a-zA-Z0-9_-]{43}$/.test(device)) throw new Error(invalid);
    return { email, status, code: device };
  } catch (error) {
    if (signal.aborted) throw new Error(cancel.aborted ? "Google sign-in cancelled." : "Google sign-in timed out. Try again.");
    throw error;
  } finally {
    if (server.listening) server.close();
    server.closeAllConnections();
  }
}
