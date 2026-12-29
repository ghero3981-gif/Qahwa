# قهوة ماشي · QAHWT MASHI

Real-time Egyptian domino in the browser: 1v1, 2v2 and 1v1v1, with spectators. Three coffeehouses, two lighting modes,
synchronised shuffling, point-by-point or rafa rafa scoring, and a waiter.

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

Set per room. Scoring is in بنط: plain بنط plays to 101/151/201, رفع to 100/150/200 (or a single round). رفع rounds
each round's total (last digit 0-5 down, 6-9 up). In 2v2 choose between counting the losing team only, or everyone
except the player who went out; a blocked round always counts the losing team only. A blocked 2v2 round is won by the
team holding the single lowest hand; equal lowest hands score nothing and the next round starts. Highest double opens
the first round; the winner opens the next. All hands are shown when a round ends.

1v1 drawing: the pile sits at the right of the table. On the round's first draw the player may look at the two end
tiles (top and bottom) and take one; that side is then fixed for both players. The round stops as soon as neither
player can move and no tile left in the pile could be played.

## فورة and the spectator vote

A فورة is one completed round with the same line-up, counted across matches; a new line-up starts again at 1. After
each فورة with a winner, the spectators present may vote: remove one losing player, both, or keep watching. It closes
when all of them have voted (a spectator offline for 60 s is dropped); any tie keeps everyone. Removing a player ends
the current match (scores are kept in the room's log), and the removed player cannot sit again for 30 s.

## Waiter timing

Arrives 60 s after a deal, returns 120 s after the orders are in, collects cups 120 s after delivery. He waits for
every connected player to answer (disconnected ones are skipped after 60 s). For testing, shorten with
`WAITER_ARRIVE_MS`, `WAITER_DELIVER_MS`, `WAITER_COLLECT_MS`, `SHUFFLE_MS`.

## Security model

The server deals, validates every move and builds a separate view for each viewer, so hidden tiles
are never sent to unauthorised browsers. Spectator chat is invisible to players. It cannot stop
people from helping each other outside the site, or one person opening a second account to watch.
