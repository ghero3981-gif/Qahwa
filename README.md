# قهوة ماشي · QAHWT MASHI

Real-time Egyptian domino in the browser: 1v1, 2v2 and 1v1v1, with spectators.

## Run it

```bash
npm ci
npm run build
npm start          # http://localhost:3000
```

Needs Node 22 or newer. To try it on phones on the same Wi-Fi, open `http://<your-computer-ip>:3000`.

Development: `npm run server` in one terminal, `npm run dev` in another.

## Put it online

The app is one Node server (site + real-time connection) plus PostgreSQL.

1. Create a free PostgreSQL database (Neon or Supabase) and copy its connection string.
2. Push this folder to a GitHub repository.
3. On Render choose New > Blueprint and pick the repository (`render.yaml` is included), then set `DATABASE_URL`.
   Any other Docker host that supports WebSockets also works (`Dockerfile` is included).

Without `DATABASE_URL` data goes to `data/qahwa.json`, which most free hosts erase on restart.
Run **one** server instance: live rooms are held in its memory.
Free hosting plans may sleep when idle, so the first visit can be slow.

## Add the voice

Drop real recordings into `client/public/voice/` (see the README there), then `npm run build`.

## Tests

```bash
npm run typecheck
npm test                              # rules + multiplayer over real sockets
npm run test:pg                       # multiplayer against a throwaway PostgreSQL
npm run build && python3 tests/e2e.py # browser test, needs Python Playwright + Chromium
```

## Layout

| Folder | What |
| --- | --- |
| `shared/` | Domino rules, table layout, message types |
| `server/` | Rooms, accounts, permissions, storage |
| `client/` | Arabic RTL interface, 3D table, sound |

## House rules

Set per room. Defaults: match to 101; highest double opens the first round (any tile may be played);
the winner opens the next; the winner takes the sum of the losers' pips; a blocked 2v2 round goes to
the team with the lower total; a tie scores nothing. All hands are shown when a round ends.

## Security model

The server deals, validates every move and builds a separate view for each viewer, so hidden tiles
are never sent to unauthorised browsers. Spectator chat is invisible to players. It cannot stop
people from helping each other outside the site, or one person opening a second account to watch.
