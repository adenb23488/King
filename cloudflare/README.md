# Kingside on Cloudflare Workers

This is the Cloudflare-native backend track for Kingside.

## Architecture
- Workers: HTTP API and authentication.
- Durable Objects: one strongly-consistent WebSocket room per game.
- D1: user accounts, ratings, challenges and game records.
- WebSockets: live board updates and chat.

## Unified Cloudflare deployment
The target layout is one Cloudflare Worker project serving the Kingside frontend as static assets and routing `/api/*` and WebSocket requests to the Worker/Durable Objects. Put the frontend entry point at `cloudflare/public/index.html`; static asset hosting is configured in `wrangler.toml`. The existing frontend has not yet been wired to this API, so accounts and multiplayer are not live until that integration and the security work below are completed.

## Setup
1. Install Node.js 20+.
2. From this directory run `npm install`.
3. Create the D1 database: `npx wrangler d1 create kingside-db`.
4. Copy the returned database ID into `wrangler.toml`.
5. Initialize D1: `npx wrangler d1 execute kingside-db --remote --file=./schema.sql`.
6. Set a secret: `npx wrangler secret put JWT_SECRET`.
7. Update `APP_ORIGIN` in `wrangler.toml` to the deployed frontend origin.
8. Test locally with `npm run dev`; deploy with `npm run deploy`.

## API
- `GET /health`
- `POST /api/auth/register` with username, email, password
- `POST /api/auth/login` with email, password
- `GET /api/me` with Bearer token
- `GET /api/leaderboard`
- `POST /api/challenges` with Bearer token
- `GET /api/games/:id/ws` WebSocket endpoint with Bearer token

## Important implementation status
This is an initial Cloudflare migration scaffold, not a production-ready multiplayer launch. The current room accepts WebSocket connections and validates legal chess moves, but it does not yet enforce player seats/turn ownership, verify that a user is one of the two challenge participants, implement matchmaking, authoritative clocks, reconnect recovery, persisted PGN/result/rating updates, or moderation/rate limits. Those are required before exposing public competitive play. The frontend also still needs to be connected to these endpoints. Keep the older root backend files as a reference until the Cloudflare version is completed and tested.


## Current deployment

- Worker: `kingside-api`
- Public address: https://kingside-api.johnsigma67cookie.workers.dev
- D1 database: `kingside-db`
- D1 tables: `users`, `games`
- Frontend: `public/index.html` (served by the Worker)
- API routes: registration, login, current profile, leaderboard, challenge creation, open challenge list, and joining a challenge.

The deployed Worker currently embeds the frontend HTML in its module so the site and API share one origin. The standalone `public/index.html` is kept as the editable frontend source. Keep the embedded copy synchronized when changing the frontend.

### Not complete yet

Challenge creation and acceptance currently reserve the two player seats in D1, but they do not yet start a live chessboard. Durable Object game rooms, authenticated WebSocket tickets, move validation/turn enforcement, persisted clocks and PGN, matchmaking, ratings updates, and chat moderation are still required before online games are production-ready. The watch page uses external Lichess live feeds.
