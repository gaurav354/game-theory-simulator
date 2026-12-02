# Corporate Reverse Auction Portal

A React + Express + SQLite classroom reverse-auction portal with isolated professor workspaces.

## Registration flow

- First screen: select Professor or Student.
- Professor: enter email ID and continue. A new professor workspace and student invitation code are created.
- Student: enter roll number, email ID, and the invitation code shared by the professor.
- No password or email OTP is used, as requested.
- Returning users can continue with the same role and identifying details. Professor accounts are matched by email; student accounts are matched by email, roll number, and workspace invitation code.

**Security note:** Passwordless, OTP-free access is intentionally low assurance. Anyone who knows a registered email address (and, for students, roll number plus invitation code) may be able to access that account. Do not use sensitive or confidential information in this classroom demo.

## Workspace lifecycle

Each professor receives a separate workspace. Professor sign-out requires confirmation and deletes that professor, all students in that workspace, sessions, groups, memberships, private costs, bids, results, and audit records. Students must register again when the professor creates a new workspace.

## Run locally

```bash
npm install
npm run dev
```

In another terminal, set `JWT_SECRET` to a random string of at least 32 characters and run:

```bash
npm run server
```

## Render Free deployment

The included `render.yaml` uses a Free web service and SQLite at `/tmp/auction-v2.sqlite`. Render Free's filesystem is ephemeral: the database can be lost after sleep, restart, or redeploy. This is suitable only for a small demonstration where an unexpected reset is acceptable. Do not treat it as durable production storage.

Render build command installs dev dependencies because Vite and TypeScript are needed to build the frontend.

## Game manual

The downloadable participant and professor guide is available at `public/Corporate_Reverse_Auction_Game_Manual.pdf`. A link is shown on the registration/login screen and inside the signed-in workspace.

## Auction formats (v2.4)

After professor sign-in, the professor selects one of four session formats:

- `sealed`: multi-round sealed-bid reverse auction with L1/L2/L3 rank feedback, cost floor, no-increase rule and minimum decrement. A supplier whose previous bid was *unranked* (e.g. a missed round filled in at the ceiling) is treated as not-L1 and must also obey the decrement. Each supplier sees the exact bid range allowed this round.
- `english`: open descending auction. Bids must be below the current lowest bid, below the ceiling and at/above the supplier's cost. Rivals see only the best price (never who bid it); a supplier is told whether they currently lead. Lowest bid at the end wins each group.
- `dutch`: the buyer's offer starts at the opening offer and rises by the increment every interval. First supplier to accept an offer at/above their cost wins that group. The maximum offer stays open for one full interval; then the group closes with no winner. Groups resolve independently. Clocks start when the professor presses **Start** (not when the session was created).
- `japanese`: descending clock from each group's ceiling. Suppliers press *Stay* at each level; silence = drop-out; suppliers whose cost exceeds the next price are removed. The last supplier standing wins immediately at the current price. If every remaining supplier is priced out at the same moment, the one who confirmed *Stay* first at the last level wins at that level.

Dutch/Japanese prices can be configured as **% of each group's ceiling (default)** or fixed ₹ amounts. Because groups have different ceilings (₹5.8 lakh to ₹21 lakh), percentages keep the clock comparable across groups; the offer is always capped at the group's ceiling.

Players always see *why* a bid or action is refused (red box beside the control, updated while typing). The results page ranks every player by **supplier surplus** and **buyer surplus**, either by share of the negotiable pool (fair across groups with different ceilings) or by raw ₹. The game manual (`public/Corporate_Reverse_Auction_Game_Manual.pdf`, 15 pages) documents every rule, worked examples and the ranking maths.

Professor tools: live group monitor, *End now*, *Cancel session* (to re-allocate or change format), CSV export of results, warning when students registered after allocation. Updates are pushed over Socket.IO with polling as a fallback (1 s while an auction is live).

## Security notes

Passwordless login is intentionally low assurance. In a classroom students usually know the professor's e-mail, so **set `PROFESSOR_EMAILS`** (Render > Environment) to the professor's address(es); nobody else can then register or sign in as professor. Professor *Sign out* still deletes the whole workspace by design (the confirmation dialog says so). Auth endpoints are rate limited (120 requests/minute/IP/route, generous for a classroom behind one campus NAT).

## Tests

```bash
npm run build && JWT_SECRET=<32+ chars> SQLITE_PATH=/tmp/t.sqlite PORT=3001 node server/index.js &
npm test          # 72 end-to-end checks: all four formats, access control, races, websockets
npm run typecheck
```

## Updating the existing Render service

1. Replace the files in the existing GitHub repository/branch with this package's contents (do not commit `.env`).
2. Commit and push to the branch connected to the Render service. Same service, same URL.
3. In Render > Environment, add `PROFESSOR_EMAILS` (optional but recommended). `NODE_VERSION=20.18.0` is set by `render.yaml`.
4. Check `/api/health` (should report `"version":"2.4.0"`).
5. Render Free sleeps after ~15 min idle and `/tmp` is wiped when it restarts: open the portal a few minutes before class and keep a free uptime monitor pinging `/api/health` during the session. Do not rely on it for durable records (use a paid plan + disk for that).
