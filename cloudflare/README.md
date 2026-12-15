# Kingside on Cloudflare

Kingside is deployed as one Cloudflare Worker with a D1 database and a Durable Object per live chess game.

## Architecture

- **Cloudflare Worker** — serves the Kingside frontend and authenticated HTTP API.
- **D1 (`kingside-db`)** — accounts, ratings, challenges, game records, and PGN.
- **Durable Objects (`GameRoom`)** — authoritative chess position, legal move validation, per-game clocks, chat, and WebSocket fan-out.
- **WebSockets** — live board and chat updates between both players.

## Deployment

The Worker is `kingside-api` at:

https://kingside-api.johnsigma67cookie.workers.dev

The deployed script serves the HTML embedded in `src/index.ts`. Keep that copy synchronized with `public/index.html`.

The Wrangler configuration documents the D1 and Durable Object bindings. The Durable Object class was provisioned with the `v1` SQLite migration.

## API

- `GET /health`
- `POST /api/auth/register`
- `POST /api/auth/login`
- `GET /api/me`
- `GET /api/leaderboard`
- `GET /api/challenges`
- `POST /api/challenges`
- `POST /api/challenges/:id/join`
- `POST /api/matchmaking`
- `GET /api/games/:id/status`
- `POST /api/games/:id/ticket`
- `GET /api/games/:id/ws` (WebSocket upgrade)

WebSocket tickets are short-lived and issued only to one of the two players in the game. The room validates player turns and legal chess moves on the server. Game positions and clocks are maintained by the room, not trusted from the browser.

## Implemented in the current multiplayer foundation

- Account registration and login with salted PBKDF2-SHA-256 password hashes.
- Private challenge creation and joining.
- Basic public matchmaking by selected time control.
- One SQLite-backed Durable Object per game.
- Authenticated WebSocket connections and reconnection replacement for the same player.
- Server-side legal move validation, including castling, en passant, and promotion.
- Live board state broadcasts.
- Server-authoritative blitz/rapid clocks with increments and timeout handling.
- In-game chat with message length and basic rate limits.
- Move/PGN persistence and win/loss/draw plus Elo rating updates when a game finishes.
- Automatic invite-link joining for signed-in users.

## Still needed before a public competitive launch

- Full end-to-end browser testing with two separate accounts/devices.
- Resign and draw-offer controls, repetition and insufficient-material draw detection.
- Stronger chat moderation and abuse controls.
- Reconnect UX, abandoned-game handling, and matchmaking cancellation.
- Game history/profile screens, anti-cheat review, and operational monitoring.
- Additional API rate limits and security review.

The implementation is a working foundation, not a claim that all production chess-site features are complete. Test with casual games before using it for rated competitive play.