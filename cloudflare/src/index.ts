import { Chess } from "chess.js";
import { DurableObject } from "cloudflare:workers";

interface Env {
  DB: D1Database;
  GAME_ROOMS: DurableObjectNamespace<GameRoom>;
  APP_ORIGIN: string;
  JWT_SECRET: string;
}

type Claims = { sub: string; username: string; exp: number };
const json = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Allow-Methods": "GET,POST,OPTIONS" } });

function b64url(bytes: Uint8Array): string {
  let s = ""; for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function unb64url(s: string): Uint8Array {
  const raw = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}
async function hmac(secret: string, data: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data)));
}
async function issueToken(user: { id: string; username: string }, secret: string): Promise<string> {
  const head = b64url(new TextEncoder().encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const body = b64url(new TextEncoder().encode(JSON.stringify({ sub: user.id, username: user.username, exp: Math.floor(Date.now()/1000)+604800 })));
  const input = head + "." + body;
  return input + "." + b64url(await hmac(secret, input));
}
async function verifyToken(token: string, secret: string): Promise<Claims | null> {
  try {
    const [head, body, sig] = token.split(".");
    if (!head || !body || !sig) return null;
    const expected = await hmac(secret, head + "." + body);
    const actual = unb64url(sig);
    if (expected.length !== actual.length || !expected.every((v,i)=>v===actual[i])) return null;
    const claims = JSON.parse(new TextDecoder().decode(unb64url(body))) as Claims;
    return claims.exp > Math.floor(Date.now()/1000) ? claims : null;
  } catch { return null; }
}
async function passwordHash(password: string, salt: string): Promise<string> {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: new TextEncoder().encode(salt), iterations: 210000, hash: "SHA-256" }, material, 256);
  return b64url(new Uint8Array(bits));
}
async function currentUser(request: Request, env: Env): Promise<Claims | null> {
  const token = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  return token ? verifyToken(token, env.JWT_SECRET) : null;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: { "Access-Control-Allow-Origin": env.APP_ORIGIN, "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Allow-Methods": "GET,POST,OPTIONS" } });
    const url = new URL(request.url);
    if (url.pathname === "/health") return json({ ok: true, service: "Kingside Cloudflare API" });

    if (url.pathname === "/api/auth/register" && request.method === "POST") {
      const body = await request.json() as { username?: string; email?: string; password?: string };
      const username = (body.username || "").trim(), email = (body.email || "").trim().toLowerCase(), password = body.password || "";
      if (!/^[A-Za-z0-9_]{3,16}$/.test(username) || !/^\S+@\S+\.\S+$/.test(email) || password.length < 10) return json({ error: "Use a 3–16 character username, valid email and password of at least 10 characters." }, 400);
      const id = crypto.randomUUID(), salt = crypto.randomUUID(), hash = salt + ":" + await passwordHash(password, salt);
      try {
        await env.DB.prepare("INSERT INTO users (id, username, email, password_hash) VALUES (?, ?, ?, ?)").bind(id, username, email, hash).run();
      } catch { return json({ error: "Username or email is already registered." }, 409); }
      const token = await issueToken({ id, username }, env.JWT_SECRET);
      return json({ token, user: { id, username, rating: 1200 } }, 201);
    }

    if (url.pathname === "/api/auth/login" && request.method === "POST") {
      const body = await request.json() as { email?: string; password?: string };
      const user = await env.DB.prepare("SELECT id, username, password_hash, rating FROM users WHERE email = ? COLLATE NOCASE").bind((body.email || "").toLowerCase()).first<{id:string;username:string;password_hash:string;rating:number}>();
      if (!user) return json({ error: "Invalid email or password." }, 401);
      const [salt, stored] = user.password_hash.split(":");
      if (await passwordHash(body.password || "", salt) !== stored) return json({ error: "Invalid email or password." }, 401);
      return json({ token: await issueToken(user, env.JWT_SECRET), user: { id: user.id, username: user.username, rating: user.rating } });
    }

    if (url.pathname === "/api/me" && request.method === "GET") {
      const claims = await currentUser(request, env); if (!claims) return json({ error: "Authentication required." }, 401);
      const user = await env.DB.prepare("SELECT id, username, rating, games_played, wins, losses, draws FROM users WHERE id = ?").bind(claims.sub).first();
      return user ? json(user) : json({ error: "Account not found." }, 404);
    }
    if (url.pathname === "/api/leaderboard" && request.method === "GET") {
      const result = await env.DB.prepare("SELECT username, rating, wins, games_played FROM users ORDER BY rating DESC LIMIT 100").all();
      return json(result.results);
    }
    if (url.pathname === "/api/challenges" && request.method === "POST") {
      const claims = await currentUser(request, env); if (!claims) return json({ error: "Authentication required." }, 401);
      const body = await request.json().catch(() => ({})) as { timeControl?: string };
      const id = crypto.randomUUID().slice(0, 10);
      await env.DB.prepare("INSERT INTO games (id, white_user_id, time_control) VALUES (?, ?, ?)").bind(id, claims.sub, body.timeControl || "5+0").run();
      return json({ id, inviteUrl: url.origin + "/?challenge=" + id }, 201);
    }
    const wsMatch = url.pathname.match(/^\/api\/games\/([a-zA-Z0-9-]+)\/ws$/);
    if (wsMatch && request.headers.get("Upgrade") === "websocket") {
      const claims = await currentUser(request, env); if (!claims) return json({ error: "Authentication required." }, 401);
      const id = env.GAME_ROOMS.idFromName(wsMatch[1]);
      return env.GAME_ROOMS.get(id).fetch(request);
    }
    return json({ error: "Not found." }, 404);
  }
};

export class GameRoom extends DurableObject<Env> {
  private game = new Chess();
  private players = new Map<WebSocket, string>();
  constructor(ctx: DurableObjectState, env: Env) { super(ctx, env); }
  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade") !== "websocket") return new Response("Expected WebSocket", { status: 426 });
    const pair = new WebSocketPair(), client = pair[0], server = pair[1];
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ joinedAt: Date.now() });
    server.send(JSON.stringify({ type: "state", fen: this.game.fen(), pgn: this.game.pgn(), turn: this.game.turn() }));
    return new Response(null, { status: 101, webSocket: client });
  }
  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    let data: { type?: string; from?: string; to?: string; promotion?: string; message?: string };
    try { data = JSON.parse(typeof message === "string" ? message : new TextDecoder().decode(message)); } catch { ws.send(JSON.stringify({type:"error",message:"Invalid message"})); return; }
    if (data.type === "move" && data.from && data.to) {
      try {
        const move = this.game.move({ from: data.from, to: data.to, promotion: data.promotion || "q" });
        this.broadcast({ type: "move", move, fen: this.game.fen(), pgn: this.game.pgn(), turn: this.game.turn(), gameOver: this.game.isGameOver() });
      } catch { ws.send(JSON.stringify({ type: "error", message: "Illegal move" })); }
    } else if (data.type === "chat" && data.message) {
      this.broadcast({ type: "chat", message: data.message.slice(0, 300), at: Date.now() });
    }
  }
  webSocketClose(ws: WebSocket): void { try { ws.close(1000, "Disconnected"); } catch {} }
  private broadcast(payload: unknown): void { for (const ws of this.ctx.getWebSockets()) { try { ws.send(JSON.stringify(payload)); } catch {} } }
}
