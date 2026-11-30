import { money, pct, FORMAT_NAME } from './util';

function csvEscape(v: any) { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }
function exportCsv(data: any) {
  const rows: any[][] = [['Format', 'Group', 'Package', 'Ceiling', 'Winner roll no.', 'Winning price', 'Winner cost', 'Buyer saving', 'Buyer saving %', 'Supplier contribution', 'Surplus left %']];
  data.reveals.forEach((g: any) => rows.push([FORMAT_NAME[data.session?.auction_type] || '', g.group_no, g.item_name, g.ceiling_price, g.winner?.roll_number ?? 'No winner', g.winner?.amount ?? '', g.winner?.private_cost ?? '', g.winner?.surplus ?? '', g.winner ? g.winner.saving_percent.toFixed(2) : '', g.winner?.contribution ?? '', g.winner ? (100 - g.winner.extraction).toFixed(2) : '']));
  rows.push([], ['Group', 'Round/level', 'Action', 'Roll no.', 'Amount', 'Private cost', 'Time']);
  data.reveals.forEach((g: any) => g.bids.forEach((b: any) => rows.push([g.group_no, b.round_no, b.action, b.roll_number, b.amount, b.private_cost, b.submitted_at])));
  const blob = new Blob([rows.map(r => r.map(csvEscape).join(',')).join('\n')], { type: 'text/csv' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `reverse-auction-results-${data.session?.auction_type || 'session'}.csv`; a.click(); URL.revokeObjectURL(a.href);
}

export default function Results({ data, isProfessor }: any) {
  if (!data?.published) return <div className="panel">The final group reveal and cross-group leaderboard appear here after the auction completes.</div>;
  const noWinner = data.reveals.filter((g: any) => !g.winner);
  const live = data.session?.auction_type !== 'sealed';
  return <>
    <div className="panel">
      <div className="sessionline"><h3>Cross-group supplier leaderboard · {FORMAT_NAME[data.session?.auction_type]} auction</h3>{isProfessor && <button className="outline" onClick={() => exportCsv(data)}>Download CSV</button>}</div>
      <p className="hint">Ranked by the share of the negotiable surplus (ceiling − cost) the buyer kept: lower “surplus left” means a more aggressive, buyer-friendly outcome.</p>
      <div className="tablewrap"><table><thead><tr><th>#</th><th>Supplier</th><th>Roll no.</th><th>Group</th><th>Winning price</th><th>Cost</th><th>Supplier contribution</th><th>Buyer saving</th><th>Saving %</th><th>Surplus left %</th></tr></thead>
        <tbody>{data.leaderboard.map((x: any, i: number) => <tr key={x.user_id}><td>{i + 1}</td><td>{x.full_name}</td><td>{x.roll_number}</td><td>{x.group_no}</td><td>{money(x.amount)}</td><td>{money(x.private_cost)}</td><td>{money(x.contribution)}</td><td>{money(x.surplus)}</td><td>{pct(x.saving_percent)}</td><td>{pct(x.surplus_percent)}</td></tr>)}
          {data.leaderboard.length === 0 && <tr><td colSpan={10}>No group produced a winner.</td></tr>}</tbody></table></div>
      {noWinner.length > 0 && <p className="hint">Groups without a winner: {noWinner.map((g: any) => g.group_no).join(', ')}.</p>}
    </div>
    {data.reveals.map((g: any) => <div className="panel" key={g.group_no}>
      <h3>Group {g.group_no} · {g.item_name}</h3>
      <p className="muted">Ceiling price: {money(g.ceiling_price)} · {g.winner ? <>Winner: <b>{g.winner.roll_number}</b> at <b>{money(g.winner.amount)}</b></> : <b>No winner</b>}</p>
      <h4>Final participant and cost reveal</h4>
      <div className="tablewrap"><table><thead><tr><th>Name</th><th>Roll no.</th><th>Role</th><th>Cost</th></tr></thead><tbody>{g.members.map((m: any) => <tr key={m.roll_number}><td>{m.full_name}</td><td>{m.roll_number}</td><td>{m.role}</td><td>{m.private_cost === null ? '—' : money(m.private_cost)}</td></tr>)}</tbody></table></div>
      <h4>{live ? 'Activity log' : 'Bid trajectory'}</h4>
      <div className="tablewrap"><table><thead><tr><th>Supplier</th><th>Roll no.</th>{!live && <th>Round</th>}{live && <th>Action</th>}<th>{live ? 'Price' : 'Bid'}</th></tr></thead><tbody>{g.bids.map((b: any, i: number) => <tr key={i}><td>{b.full_name}</td><td>{b.roll_number}</td>{!live && <td>{b.round_no}</td>}{live && <td>{b.action}</td>}<td>{money(b.amount)}</td></tr>)}{g.bids.length === 0 && <tr><td colSpan={4}>No activity recorded.</td></tr>}</tbody></table></div>
    </div>)}
  </>;
}
