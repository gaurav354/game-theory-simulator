import { useState } from 'react';
import { money, pct, FORMAT_NAME } from './util';

function csvEscape(v: any) { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }
function exportCsv(data: any) {
  const fmt = FORMAT_NAME[data.session?.auction_type] || '';
  const rows: any[][] = [['SUPPLIER RANKING (by share of surplus)'], ['Rank (share)', 'Rank (Rs)', 'Roll no.', 'Group', 'Outcome', 'Private cost', 'Winning price', 'Supplier surplus', 'Share of surplus %']];
  data.supplier_ranking.forEach((r: any) => rows.push([r.rank_share, r.rank_amount, r.roll_number, r.group_no, r.outcome, r.private_cost, r.winning_price ?? '', r.surplus, r.share.toFixed(2)]));
  rows.push([], ['BUYER RANKING (by share of surplus)'], ['Rank (share)', 'Rank (Rs)', 'Roll no.', 'Group', 'Outcome', 'Ceiling', 'Price paid', 'Buyer surplus', 'Saving % of ceiling', 'Share of surplus %']);
  data.buyer_ranking.forEach((r: any) => rows.push([r.rank_share, r.rank_amount, r.roll_number, r.group_no, r.outcome, r.ceiling_price, r.winning_price ?? '', r.surplus, r.saving_percent.toFixed(2), r.share.toFixed(2)]));
  rows.push([], ['GROUP OUTCOMES', fmt], ['Group', 'Package', 'Ceiling', 'Winner roll no.', 'Winning price', 'Winner cost', 'Buyer saving', 'Supplier contribution']);
  data.reveals.forEach((g: any) => rows.push([g.group_no, g.item_name, g.ceiling_price, g.winner?.roll_number ?? 'No winner', g.winner?.amount ?? '', g.winner?.private_cost ?? '', g.winner?.surplus ?? '', g.winner?.contribution ?? '']));
  rows.push([], ['ACTIVITY LOG'], ['Group', 'Round/level', 'Action', 'Roll no.', 'Amount', 'Private cost', 'Time']);
  data.reveals.forEach((g: any) => g.bids.forEach((b: any) => rows.push([g.group_no, b.round_no, b.action, b.roll_number, b.amount, b.private_cost, b.submitted_at])));
  const blob = new Blob([rows.map(r => r.map(csvEscape).join(',')).join('\n')], { type: 'text/csv' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `reverse-auction-results-${data.session?.auction_type || 'session'}.csv`; a.click(); URL.revokeObjectURL(a.href);
}

const medal = (r: number) => r === 1 ? '🥇' : r === 2 ? '🥈' : r === 3 ? '🥉' : '';

function Toggle({ by, setBy }: { by: 'share' | 'amount'; setBy: (v: 'share' | 'amount') => void }) {
  return <div className="rank-tabs" role="group" aria-label="Rank by"><button className={by === 'share' ? 'on' : ''} onClick={() => setBy('share')}>Rank by % share</button><button className={by === 'amount' ? 'on' : ''} onClick={() => setBy('amount')}>Rank by ₹ surplus</button></div>;
}

export default function Results({ data, isProfessor, userId }: any) {
  const [by, setBy] = useState<'share' | 'amount'>('share');
  if (!data?.published) return <div className="panel">The final group reveal and player rankings appear here after the auction completes.</div>;
  const rk = by === 'share' ? 'rank_share' : 'rank_amount', sk = by === 'share' ? 'share' : 'surplus';
  const order = (rows: any[]) => [...rows].sort((a, b) => a[rk] - b[rk] || b[sk === 'share' ? 'surplus' : 'share'] - a[sk === 'share' ? 'surplus' : 'share'] || a.roll_number.localeCompare(b.roll_number));
  const suppliers = order(data.supplier_ranking || []), buyers = order(data.buyer_ranking || []);
  const noWinner = data.reveals.filter((g: any) => !g.winner);
  const live = data.session?.auction_type !== 'sealed';
  return <>
    <div className="panel">
      <div className="sessionline"><h3>Player rankings · {FORMAT_NAME[data.session?.auction_type]} auction</h3><div className="actions" style={{ margin: 0 }}><Toggle by={by} setBy={setBy} />{isProfessor && <button className="outline" onClick={() => exportCsv(data)}>Download CSV</button>}</div></div>
      <p className="hint"><b>Supplier surplus</b> = winning price − your cost (0 if you did not win). <b>Buyer surplus</b> = ceiling price − price paid (0 if the group made no deal). The <b>% share</b> is each side's part of the negotiable pool (ceiling − winner's cost): supplier share + buyer share = 100% in every group that made a deal. Groups have different ceilings, so % share is the fair way to compare players across groups; switch to ₹ to rank raw rupee surplus. Equal values share a rank.</p>
    </div>

    <div className="panel"><h3>Supplier ranking — by supplier surplus</h3>
      <div className="tablewrap"><table><thead><tr><th>Rank</th><th>Supplier</th><th>Group</th><th>Outcome</th><th>Cost</th><th>Winning price</th><th>Supplier surplus</th><th>Share of pool</th>{by === 'share' ? <th>₹ rank</th> : <th>% rank</th>}</tr></thead>
        <tbody>{suppliers.map((r: any) => <tr key={r.user_id} className={r.user_id === userId ? 'me' : ''}><td><span className="medal">{medal(r[rk])} {r[rk]}</span></td><td>{r.roll_number}{r.user_id === userId ? ' (you)' : ''}</td><td>{r.group_no}</td><td>{r.outcome}</td><td>{money(r.private_cost)}</td><td>{money(r.winning_price)}</td><td>{money(r.surplus)}</td><td>{pct(r.share)}</td><td>{by === 'share' ? r.rank_amount : r.rank_share}</td></tr>)}
          {suppliers.length === 0 && <tr><td colSpan={9}>No suppliers.</td></tr>}</tbody></table></div>
      <p className="hint">Suppliers who did not win earn zero surplus and share the lowest rank.</p></div>

    <div className="panel"><h3>Buyer ranking — by buyer surplus</h3>
      <div className="tablewrap"><table><thead><tr><th>Rank</th><th>Buyer</th><th>Group</th><th>Package</th><th>Ceiling</th><th>Price paid</th><th>Buyer surplus</th><th>Saving % of ceiling</th><th>Share of pool</th>{by === 'share' ? <th>₹ rank</th> : <th>% rank</th>}</tr></thead>
        <tbody>{buyers.map((r: any) => <tr key={r.user_id} className={r.user_id === userId ? 'me' : ''}><td><span className="medal">{medal(r[rk])} {r[rk]}</span></td><td>{r.roll_number}{r.user_id === userId ? ' (you)' : ''}</td><td>{r.group_no}</td><td>{r.item_name}</td><td>{money(r.ceiling_price)}</td><td>{money(r.winning_price)}</td><td>{money(r.surplus)}</td><td>{pct(r.saving_percent)}</td><td>{pct(r.share)}</td><td>{by === 'share' ? r.rank_amount : r.rank_share}</td></tr>)}
          {buyers.length === 0 && <tr><td colSpan={10}>No buyers.</td></tr>}</tbody></table></div>
      <p className="hint">A buyer's surplus is the mirror image of the winning supplier's: the lower the winning price, the higher the buyer surplus.{noWinner.length > 0 && <> Groups without a deal: {noWinner.map((g: any) => g.group_no).join(', ')} (buyer and suppliers score 0 there).</>}</p></div>

    {data.reveals.map((g: any) => <div className="panel" key={g.group_no}>
      <h3>Group {g.group_no} · {g.item_name}</h3>
      <p className="muted">Ceiling price: {money(g.ceiling_price)} · {g.winner ? <>Winner: <b>{g.winner.roll_number}</b> at <b>{money(g.winner.amount)}</b> · buyer surplus <b>{money(g.winner.surplus)}</b> · supplier surplus <b>{money(g.winner.contribution)}</b></> : <b>No winner</b>}</p>
      <h4>Final participant and cost reveal</h4>
      <div className="tablewrap"><table><thead><tr><th>Name</th><th>Roll no.</th><th>Role</th><th>Cost</th></tr></thead><tbody>{g.members.map((m: any) => <tr key={m.roll_number}><td>{m.full_name}</td><td>{m.roll_number}</td><td>{m.role}</td><td>{m.private_cost === null ? '—' : money(m.private_cost)}</td></tr>)}</tbody></table></div>
      <h4>{live ? 'Activity log' : 'Bid trajectory'}</h4>
      <div className="tablewrap"><table><thead><tr><th>Supplier</th><th>Roll no.</th>{!live && <th>Round</th>}{live && <th>Action</th>}<th>{live ? 'Price' : 'Bid'}</th></tr></thead><tbody>{g.bids.map((b: any, i: number) => <tr key={i}><td>{b.full_name}</td><td>{b.roll_number}</td>{!live && <td>{b.round_no}</td>}{live && <td>{b.action}</td>}<td>{money(b.amount)}</td></tr>)}{g.bids.length === 0 && <tr><td colSpan={4}>No activity recorded.</td></tr>}</tbody></table></div>
    </div>)}
  </>;
}
