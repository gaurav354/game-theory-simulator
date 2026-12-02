// End-to-end regression suite. Usage: node tests/e2e.mjs http://localhost:3101
import { io } from 'socket.io-client';
import { sleep, check, summary, setup } from './lib.mjs';
const base = process.argv[2] || 'http://localhost:3001';
const suppliersOf = async S => { const out = []; for (const s of S) { const w = await s.api('GET', '/api/workspace'); if (w.workspace?.role === 'supplier') out.push({ ...s, w: w.workspace }); } return out; };
const waitFor = async (fn, ms = 15000, every = 250) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn(); if (v) return v; await sleep(every); } return null; };

function checkRankings(res, label) {
  const sr = res.supplier_ranking || [], br = res.buyer_ranking || [];
  check(`${label}: ranking tables present (all suppliers and all buyers)`, sr.length > 0 && br.length > 0, `${sr.length} suppliers, ${br.length} buyers`);
  const winners = sr.filter(r => r.outcome === 'Won');
  check(`${label}: supplier surplus = winning price - cost; losers score 0`, winners.every(r => Math.abs(r.surplus - (r.winning_price - r.private_cost)) < 1e-6) && sr.filter(r => r.outcome !== 'Won').every(r => r.surplus === 0));
  const pairsOk = winners.every(w => { const b = br.find(x => x.group_no === w.group_no); return b && Math.abs(b.surplus - (w.ceiling_price - w.winning_price)) < 1e-6 && Math.abs(b.share + w.share - 100) < 1e-6; });
  check(`${label}: buyer surplus = ceiling - price and buyer share + supplier share = 100%`, pairsOk);
  const sorted = [...sr].sort((a, b) => a.rank_share - b.rank_share);
  check(`${label}: supplier ranks follow share order (rank 1 has the highest share)`, sorted[0].rank_share === 1 && sorted.every((r, i) => i === 0 || sorted[i - 1].share >= r.share - 1e-9));
  const bs = [...br].sort((a, b) => a.rank_amount - b.rank_amount);
  check(`${label}: buyer ranks by rupee surplus are non-increasing`, bs.every((r, i) => i === 0 || bs[i - 1].surplus >= r.surplus - 1e-9));
}
const base_cfg = { title: 't', group_mode: 'groups', group_target: 2, total_rounds: 1, round_seconds: 60, delta_percent: .5 };

console.log('== DUTCH ==');
{
  const { P, S } = await setup(base, 'd1', 5);
  const cr = await P('POST', '/api/sessions', { ...base_cfg, auction_type: 'dutch', price_basis: 'percent', opening_price: 50, price_step: 10, max_price: 90, step_seconds: 3 });
  check('dutch session created', cr.ok, cr.error);
  const sid = cr.session.id;
  await sleep(5000); // professor takes a while before pressing Start
  await P('POST', `/api/sessions/${sid}/start`);
  await sleep(600);
  let o = await P('GET', '/api/admin/overview');
  check('prices start at opening offer (not advanced while waiting)', o.groups.every(g => g.current_price === Math.round(g.ceiling_price * .5)), o.groups.map(g => g.current_price + '/' + g.ceiling_price).join(' '));
  check('offer never exceeds ceiling; per-group max & step are set', o.groups.every(g => g.max_price <= g.ceiling_price && g.price_step > 0));
  const sup = await suppliersOf(S);
  // below cost → rejected
  const poor = sup.find(x => x.w.group.current_price < x.w.private_cost);
  if (poor) { const r = await poor.api('POST', '/api/accept-offer'); check('accept below private cost rejected', r.status === 400, r.error); }
  // race: two suppliers of the same group try at the same moment as soon as both can afford it
  const byGroup = {}; sup.forEach(x => (byGroup[x.w.group.group_no] ||= []).push(x));
  const pair = Object.values(byGroup).find(a => a.length >= 2) || Object.values(byGroup)[0];
  const ready = await waitFor(async () => { const ws = await Promise.all(pair.map(p => p.api('GET', '/api/workspace'))); return ws.every(w => w.workspace.current_price >= w.workspace.private_cost) });
  check('offer eventually covers supplier costs', !!ready);
  const rs = await Promise.all(pair.map(p => p.api('POST', '/api/accept-offer')));
  const wins = rs.filter(r => r.status === 200).length;
  check('exactly one supplier wins a simultaneous acceptance', pair.length < 2 ? wins === 1 : wins === 1, rs.map(r => r.status).join(','));
  const done = await waitFor(async () => (await P('GET', '/api/admin/overview')).session.status === 'completed', 30000);
  check('session completes once every group has a winner or closed', !!done);
  const res = await P('GET', '/api/results');
  check('results available (was HTTP 500 before)', res.status === 200 && res.published, `status ${res.status}`);
  check('results show the winner with a price at or above cost', res.leaderboard?.length >= 1 && res.leaderboard.every(x => x.amount >= x.private_cost));
  checkRankings(res, 'dutch');
  check('results include the dutch activity log', res.reveals.some(g => g.bids.some(b => b.action === 'accept')));
  o = await P('GET', '/api/admin/overview');
  check('groups with no acceptance close with no winner (not hang)', o.groups.every(g => g.winner_roll || g.closed));
  const st = await S[0].api('GET', '/api/results'); check('student can see published results', st.published === true);
}

console.log('== DUTCH: max offer stays open for one interval ==');
{
  const { P, S } = await setup(base, 'd2', 2);
  const cr = await P('POST', '/api/sessions', { ...base_cfg, group_target: 1, auction_type: 'dutch', price_basis: 'percent', opening_price: 50, price_step: 50, max_price: 100, step_seconds: 4 }); const sid = cr.session.id;
  await P('POST', `/api/sessions/${sid}/start`);
  const sup = (await suppliersOf(S))[0];
  const atMax = await waitFor(async () => { const w = await sup.api('GET', '/api/workspace'); return w.workspace.current_price >= w.workspace.group.max_price ? w : null }, 10000, 200);
  check('offer reaches the group maximum (<= ceiling)', !!atMax && atMax.workspace.group.max_price <= atMax.workspace.group.ceiling_price);
  const r = await sup.api('POST', '/api/accept-offer');
  check('supplier can still accept AT the maximum offer', r.status === 200, r.error);
}

console.log('== JAPANESE ==');
{
  const { P, S } = await setup(base, 'j1', 4);
  const cr = await P('POST', '/api/sessions', { ...base_cfg, group_target: 1, auction_type: 'japanese', price_basis: 'percent', price_step: 15, step_seconds: 2 }); const sid = cr.session.id;
  await P('POST', `/api/sessions/${sid}/start`);
  const sup = await suppliersOf(S);
  let done = false;
  for (let i = 0; i < 60 && !done; i++) { for (const s of sup) await s.api('POST', '/api/japanese-decision', { decision: 'stay' }); done = (await P('GET', '/api/admin/overview')).session.status === 'completed'; await sleep(500); }
  check('japanese session completes', done);
  const res = await P('GET', '/api/results');
  check('results available (was HTTP 500 before)', res.status === 200 && res.published, `status ${res.status}`);
  check('a winner is always produced when suppliers stay (tie-break instead of no-winner)', res.leaderboard?.length === 1, JSON.stringify(res.leaderboard?.map(x => x.amount)));
  check('winner price >= winner cost', res.leaderboard?.[0]?.amount >= res.leaderboard?.[0]?.private_cost);
  checkRankings(res, 'japanese');
}
{
  const { P, S } = await setup(base, 'j2', 4);
  const cr = await P('POST', '/api/sessions', { ...base_cfg, group_target: 1, auction_type: 'japanese', price_basis: 'percent', price_step: 2, step_seconds: 30 }); const sid = cr.session.id;
  await P('POST', `/api/sessions/${sid}/start`);
  const sup = await suppliersOf(S);
  await sup[0].api('POST', '/api/japanese-decision', { decision: 'stay' });
  const d1 = await sup[1].api('POST', '/api/japanese-decision', { decision: 'drop' });
  const again = await sup[1].api('POST', '/api/japanese-decision', { decision: 'stay' });
  check('dropped supplier cannot re-enter', again.status === 409, again.error);
  const d2 = await sup[2].api('POST', '/api/japanese-decision', { decision: 'drop' });
  const o = await P('GET', '/api/admin/overview');
  check('last supplier standing wins immediately at the current price', o.groups[0].winner_roll === sup[0].user.roll_number && o.groups[0].winner_amount === o.groups[0].ceiling_price, JSON.stringify(o.groups[0].winner_roll));
  check('session completes when the only group is decided', o.session.status === 'completed');
}

console.log('== ENGLISH ==');
{
  const { P, S } = await setup(base, 'e1', 4);
  const cr = await P('POST', '/api/sessions', { ...base_cfg, group_target: 1, auction_type: 'english', round_seconds: 120 }); const sid = cr.session.id;
  await P('POST', `/api/sessions/${sid}/start`);
  const sup = await suppliersOf(S);
  check('private costs are whole rupees', sup.every(s => Number.isInteger(s.w.private_cost)));
  const a = sup[0], b = sup[1];
  const bidA = Math.max(a.w.private_cost, b.w.private_cost) + 5000;
  const r1 = await a.api('POST', '/api/live-bid', { amount: bidA }); check('first bid accepted', r1.status === 200, r1.error);
  const w = await b.api('GET', '/api/workspace');
  check('rival identity is NOT exposed', (w.workspace.live_bids || []).every(x => !('full_name' in x) && !('user_id' in x)), JSON.stringify(w.workspace.live_bids));
  check('visible best bid equals the rival bid', w.workspace.best_bid === bidA);
  check('leader flag set for the bidder only', (await a.api('GET', '/api/workspace')).workspace.is_leading === true && w.workspace.is_leading === false);
  const same = await b.api('POST', '/api/live-bid', { amount: bidA }); check('bid equal to current lowest rejected', same.status === 400);
  const low = await b.api('POST', '/api/live-bid', { amount: b.w.private_cost - 1 }); check('bid below private cost rejected', low.status === 400);
  const bidB = Math.max(b.w.private_cost, 0) + 0; const ok = await b.api('POST', '/api/live-bid', { amount: Math.max(b.w.private_cost, bidA - 2000) }); check('undercut accepted', ok.status === 200 || b.w.private_cost >= bidA, ok.error);
  const buyer = (await Promise.all(S.map(async s => ({ s, w: (await s.api('GET', '/api/workspace')).workspace })))).find(x => x.w.role === 'buyer');
  const bb = await buyer.s.api('POST', '/api/live-bid', { amount: 1 }); check('buyer cannot bid', bb.status === 403);
  const end = await P('POST', `/api/sessions/${sid}/end`); check('professor can end the auction early', end.status === 200, end.error);
  const res = await P('GET', '/api/results'); check('results show the lowest bid as winner', res.published && res.leaderboard.length === 1);
  checkRankings(res, 'english');
}

console.log('== SEALED ==');
{
  const { P, S } = await setup(base, 's1', 4);
  const cr = await P('POST', '/api/sessions', { ...base_cfg, group_target: 1, total_rounds: 2, round_seconds: 60, delta_percent: 5 }); const sid = cr.session.id;
  await P('POST', `/api/sessions/${sid}/start`);
  const sup = await suppliersOf(S);
  const [a, b, c] = sup;
  const lim = (await b.api('GET', '/api/workspace')).workspace.bid_limit;
  check('bid limits are exposed to the supplier', lim && lim.min === b.w.private_cost && lim.max === b.w.group.ceiling_price);
  const a1 = Math.ceil(a.w.private_cost) + 1000; check('round-1 bid accepted', (await a.api('POST', '/api/bids', { amount: a1 })).status === 200);
  const dup = await a.api('POST', '/api/bids', { amount: a1 - 1 }); check('second bid in the same round rejected', dup.status === 409);
  // b and c don't bid; round closes by force
  await P('POST', `/api/sessions/${sid}/advance`, { force: true });
  const ceil = b.w.group.ceiling_price;
  const lim2 = (await b.api('GET', '/api/workspace')).workspace.bid_limit;
  check('unranked (auto-filled) supplier is told to cut by the decrement', lim2.must_decrement === true && Math.abs(lim2.max - (ceil - ceil * 0.05)) < 1, JSON.stringify(lim2));
  check('bid limit carries the previous bid and ceiling for explanations', lim2.prev_amount === ceil && lim2.ceiling === ceil, JSON.stringify(lim2));
  const r = await b.api('POST', '/api/bids', { amount: ceil - 1 }); check('unranked supplier cannot skip the minimum decrement (was accepted before)', r.status === 400, r.error);
  const up = await a.api('POST', '/api/bids', { amount: a1 + 1 }); check('bids cannot increase', up.status === 400);
  const lo = await a.api('POST', '/api/bids', { amount: a1 - 1 >= a.w.private_cost ? a1 - 1 : a1 }); check('L1 supplier may bid any lower value', lo.status === 200, lo.error);
  const end = await P('POST', `/api/sessions/${sid}/end`);
  const res = await P('GET', '/api/results'); check('sealed results published after final round', res.published && res.leaderboard.length >= 1);
  checkRankings(res, 'sealed');
}

console.log('== SECURITY / ROBUSTNESS ==');
{
  const { P, S, c } = await setup(base, 'x1', 3);
  const other = await setup(base, 'x2', 3);
  const sid = (await P('POST', '/api/sessions', { ...base_cfg, group_target: 1, auction_type: 'english', round_seconds: 60 })).session.id;
  check('student cannot use professor endpoints', (await S[0].api('POST', `/api/sessions/${sid}/start`)).status === 403);
  check('another professor cannot touch this session', (await other.P('POST', `/api/sessions/${sid}/start`)).status === 404);
  check('another professor cannot cancel/end it', (await other.P('POST', `/api/sessions/${sid}/cancel`)).status === 404);
  check('unknown API route returns JSON 404', (await c.anon('GET', '/api/nope')).status === 404);
  check('missing token returns 401', (await c.anon('GET', '/api/workspace')).status === 401);
  const bad = await c.anon('POST', '/api/auth/register', { role: 'student', email: 'a@b.co', roll_number: 'Z', workspace_code: 'WRONG' }); check('wrong invitation code rejected', bad.status === 400);
  const cancel = await P('POST', `/api/sessions/${sid}/cancel`); check('professor can cancel a ready session and start over', cancel.status === 200);
  const again = await P('POST', '/api/sessions', { ...base_cfg, group_target: 1, auction_type: 'sealed', total_rounds: 1, round_seconds: 15, delta_percent: 1 }); check('new session can be created after cancel', again.ok);
  const bad2 = await P('POST', '/api/sessions', { ...base_cfg, auction_type: 'dutch', price_basis: 'percent', opening_price: 50, price_step: 1, max_price: 150, step_seconds: 3 }); check('invalid dutch config (>100%) rejected', bad2.status === 400);
}

console.log('== WEBSOCKET ==');
{
  const { P, S } = await setup(base, 'w1', 3);
  const sid = (await P('POST', '/api/sessions', { ...base_cfg, group_target: 1, auction_type: 'english', round_seconds: 60 })).session.id;
  const tok = S[0].api; // reuse a token via login
  const login = await (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ role: 'student', email: `s1-w1@x.edu`, roll_number: 'Rw11', workspace_code: (await P('GET', '/api/me')).invitation_code }) })).json();
  const sock = io(base, { auth: { token: login.token }, transports: ['websocket'] });
  let got = 0; sock.on('changed', () => got++); sock.on('connect', () => sock.emit('join-session', sid));
  await sleep(800); await P('POST', `/api/sessions/${sid}/start`); await sleep(800);
  check('authenticated student socket receives live "changed" push', got >= 1, `events=${got}`);
  const rogue = io(base, { auth: { token: 'bad' }, transports: ['websocket'] }); let rg = 0; rogue.on('changed', () => rg++); rogue.on('connect', () => rogue.emit('join-session', sid));
  await sleep(500); await P('POST', `/api/sessions/${sid}/end`); await sleep(800);
  check('unauthenticated socket receives nothing', rg === 0);
  sock.close(); rogue.close();
}
process.exit(summary() ? 1 : 0);
