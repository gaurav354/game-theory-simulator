# v2.4.0 — rejection reasons, surplus rankings, full manual

1. **Players now see why a bid is invalid.** Bid boxes validate while typing and on Submit, showing a red explanation next to the control (below cost, at/above ceiling, bigger than last round, minimum decrement not met with the exact maximum allowed, not below the current lowest bid, cannot bid this round). Server rejections (e.g. someone undercut you a moment ago) appear in the same place and stay until you edit the value. Dutch and Japanese buttons explain why they are disabled (offer/clock below your cost).
2. **Results rank every player by surplus.** New *Supplier ranking* (supplier surplus = winning price − cost; 0 for non-winners) and *Buyer ranking* (buyer surplus = ceiling − price; 0 if no deal), each switchable between **% share of the pool** (ceiling − winner's cost; comparable across groups with different ceilings) and **₹ surplus**. Ties share a rank, your own row is highlighted, CSV export includes both rankings.
3. **Game manual rewritten (4 → 15 pages)**: quick start, roles and visibility, professor guide with parameter reference, all four formats with worked examples, a table of every refusal message, ranking definitions with examples, class plan and debrief questions, FAQ, limitations, package appendix and cheat sheet.
4. API: `/api/results` now returns `supplier_ranking` and `buyer_ranking`; `bid_limit` carries `prev_amount` and `ceiling`. Test suite extended to 72 checks plus browser tests.

# v2.3.0 — audit fixes

## Critical (would break a live class)
1. **Dutch & Japanese results crashed (HTTP 500)** — query used a non-existent column `groups.created_at`. The client treated *any* error as "log out", so every user was signed out the moment a Dutch/Japanese session finished. Fixed query; client now signs out only on 401 and shows a retry banner on network errors.
2. **Dutch clock started at session creation, not at Start** — if the professor waited, prices had already jumped at the first tick. Clocks now reset on Start.
3. **Server could crash on Japanese price floor** — double-quoted string literal in SQL (`"supplier"`) is an error in better-sqlite3 (DQS disabled) and the exception escaped the timer. Removed; the scheduler is also wrapped in try/catch and Express has a global JSON error handler.

## Rule / fairness bugs
4. Japanese: if all remaining suppliers were priced out in one step, the group ended with **no winner** even though everybody had stayed. Now first-to-confirm wins at the last level. Last supplier standing now wins immediately on a drop-out instead of waiting for the interval.
5. Dutch: the maximum offer was never actually acceptable for the last open group (session closed the instant it was reached). Maximum offer now stays open one full interval, then the group closes.
6. Dutch/Japanese used one absolute ₹ clock for groups whose ceilings differ 3.6× (the offer could exceed a group's ceiling). Added "% of each group's ceiling" (default) and cap offers at the ceiling.
7. Sealed: a supplier whose previous bid was an auto-filled ceiling (unranked) skipped the minimum-decrement rule. Now treated as not-L1.
8. Private costs had paise (₹652,373.58) while the UI shows whole rupees, so a student could bid the *displayed* cost and be rejected. Costs are now whole rupees; error messages use ₹ formatting.

## Privacy / security
9. English: `/api/workspace` returned bidder names with the top bids. Now amounts only.
10. Socket.IO rooms were joinable by anyone; now token-verified and workspace-scoped.
11. Auth rate limiting, request size limit 100 kb, JSON 404 for unknown `/api/*`, optional `PROFESSOR_EMAILS` allow-list.

## UX / operations
12. Countdown showed 86,400 s for Dutch/Japanese; now shows time to next price change. Countdowns use server time (wrong phone clocks no longer matter).
13. Student views: allowed bid range (sealed), "you hold the lowest bid" (English), winner / no-winner banners, buyer live status per format; action feedback messages ("Bid accepted…") instead of "Action completed".
14. Professor: live group monitor, End now, Cancel session (previously a wrongly configured session could not be replaced), late-registrant warning, results CSV export.
15. Client really uses Socket.IO now (server emitted events nobody listened to; report claimed real-time). Polling is 1 s while live, 3 s otherwise; results fetched only when complete (≈3× fewer requests).
16. Build: `vite build` (type errors no longer fail a deploy; `npm run typecheck` separate), Node 20 pinned, `.tsbuildinfo` removed, `.gitignore` added, source split into readable modules.
