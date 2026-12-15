# Kingside Multiplayer Backend

Node.js + Express + Socket.IO + chess.js + Prisma/PostgreSQL backend foundation.

## Local setup
1. Install Node.js 20+ and PostgreSQL.
2. Copy `.env.example` to `.env` and set `DATABASE_URL` and a long random `JWT_SECRET`.
3. Run `npm install`.
4. Run `npx prisma generate && npx prisma db push`.
5. Run `npm start`.

Health check: `GET /health`.

## API
- `POST /api/auth/register` — create an account (username, email, password; minimum 10-character password).
- `POST /api/auth/login` — receive a JWT.
- `GET /api/me` — current account (Bearer token).
- `GET /api/leaderboard` — top 100 ratings.
- `POST /api/challenges` — create a private challenge (Bearer token).
- `POST /api/matchmaking/join` — join a time-control queue (Bearer token).

## Socket.IO events
Authenticate with `auth: { token }`. Emit `game:join` with `{ gameId }`, `game:move` with `{ gameId, from, to, promotion }`, and `game:chat` with `{ gameId, message }`. Listen for `game:state`, `game:error`, and `game:chat`.

## Deployment
Push this repository to GitHub, then create a Render Blueprint from `render.yaml`. Set `CLIENT_ORIGIN` and `PUBLIC_APP_URL` to the deployed Kingside frontend URL.

## Production hardening required
This is an initial backend scaffold, not a finished competitive chess service. Before public launch, implement persisted active games, server-authoritative clock ticking and timeout adjudication, matchmaking cancellation/duplicate queue protection, challenge acceptance authorization, transactional Elo updates, rate limits, email verification/password reset, moderation, reconnect grace periods, and comprehensive integration/security tests. The current in-memory game/queue state resets on server restart.
