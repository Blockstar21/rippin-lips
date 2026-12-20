# Rippin' Lips

A realistic 3D fishing game (Three.js) with online tournaments and player accounts.

- `public/` is the game. It is plain static files with no build step.
- `server.js` serves the game and the tournament/account API (`/api/...`). It has no dependencies.

Run it with `node server.js`. Set `PORT` (default 8080) and `DATA_DIR` (where `db.json` is kept; use a volume on Railway).
