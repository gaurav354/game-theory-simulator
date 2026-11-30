import { useState } from 'react';
import { Play, Square, XCircle } from 'lucide-react';
import { Stat, money, useCountdown, fmtTime, FORMAT_NAME } from './util';

function Monitor({ session, groups }: any) {
  const t = session.auction_type;
  return <div className="panel"><h3>Live group monitor</h3>
    <div className="tablewrap"><table><thead><tr><th>Group</th><th>Package</th><th>Buyer</th><th>Suppliers</th>
      {t === 'sealed' && <th>Bids this round</th>}{t === 'english' && <><th>Lowest bid</th><th>Bids</th></>}{t === 'dutch' && <th>Current offer / max</th>}{t === 'japanese' && <><th>Clock price</th><th>Still in</th></>}
      <th>Outcome</th></tr></thead>
      <tbody>{groups.map((g: any) => <tr key={g.id}><td>{g.group_no}</td><td>{g.item_name}<div className="hint">Ceiling {money(g.ceiling_price)}</div></td><td>{g.buyer}</td><td>{g.suppliers}</td>
        {t === 'sealed' && <td>{g.submitted}/{g.suppliers}</td>}
        {t === 'english' && <><td>{money(g.best_bid)}</td><td>{g.bid_count}</td></>}
        {t === 'dutch' && <td>{money(g.current_price)} / {money(g.max_price)}</td>}
        {t === 'japanese' && <><td>{money(g.current_price)}</td><td>{g.active_suppliers}/{g.suppliers}</td></>}
        <td>{g.winner_roll ? <b>{g.winner_roll} @ {money(g.winner_amount)}</b> : g.closed ? 'Closed – no winner' : session.status === 'active' ? 'Running…' : session.status === 'completed' ? 'No winner' : 'Not started'}</td></tr>)}</tbody></table></div>
    <p className="hint">Only the professor sees roll numbers and live prices here. Students never receive this view.</p></div>;
}

export default function ProfessorOverview({ students, overview, session, format, setFormat, busy, action }: any) {
  const [title, setTitle] = useState('Game Theory Reverse Auction');
  const [groupMode, setGroupMode] = useState('groups'), [target, setTarget] = useState(4);
  const [rounds, setRounds] = useState(3), [roundSeconds, setRoundSeconds] = useState(60), [delta, setDelta] = useState(0.5);
  const [basis, setBasis] = useState<'percent' | 'absolute'>('percent');
  const [opening, setOpening] = useState(50), [step, setStep] = useState(1), [maxPrice, setMaxPrice] = useState(95), [stepSeconds, setStepSeconds] = useState(6);
  const left = useCountdown(session?.deadline, session?.status === 'active');
  const unit = basis === 'percent' ? '% of ceiling' : '₹';
  const live = session?.auction_type && session.auction_type !== 'sealed';
  const changeFormat = (f: string) => {
    setFormat(f);
    if (f === 'japanese') { setStep(basis === 'percent' ? 2 : 20000); setStepSeconds(8); }
    if (f === 'dutch') { setOpening(basis === 'percent' ? 50 : 400000); setStep(basis === 'percent' ? 1 : 10000); setMaxPrice(basis === 'percent' ? 95 : 1000000); setStepSeconds(6); }
  };
  const changeBasis = (b: 'percent' | 'absolute') => {
    setBasis(b);
    if (format === 'dutch') { setOpening(b === 'percent' ? 50 : 400000); setStep(b === 'percent' ? 1 : 10000); setMaxPrice(b === 'percent' ? 95 : 1000000); }
    if (format === 'japanese') setStep(b === 'percent' ? 2 : 20000);
  };
  const canCreate = !busy && students.length >= 2 && (!session || session.status === 'completed');
  const create = () => action('/sessions', { title, group_mode: groupMode, group_target: target, total_rounds: rounds, round_seconds: roundSeconds, delta_percent: delta, auction_type: format, price_basis: basis, opening_price: opening, price_step: step, step_seconds: stepSeconds, max_price: maxPrice });
  const confirmDo = (msg: string, path: string, body?: any) => { if (window.confirm(msg)) action(path, body); };

  return <>
    <div className="stats">
      <Stat label="Registered students" value={students.length} />
      <Stat label="Session status" value={session?.status || 'Not created'} />
      <Stat label="Format" value={session ? FORMAT_NAME[session.auction_type] : '—'} />
      <Stat label={session?.auction_type === 'sealed' ? 'Round' : 'Time left'} value={!session ? '—' : session.auction_type === 'sealed' ? `${session.current_round}/${session.total_rounds}` : session.deadline ? fmtTime(left) : live ? 'live clocks' : '—'} />
    </div>
    {overview?.unassigned > 0 && session && session.status !== 'completed' && <div className="notice warn">{overview.unassigned} student{overview.unassigned > 1 ? 's' : ''} registered after groups were allocated and {overview.unassigned > 1 ? 'are' : 'is'} not in this session. Cancel the session and create it again to include everyone.</div>}

    {session && session.status !== 'completed' && <div className="panel"><h3>Live session controls</h3>
      <div className="sessionline"><span className="status">{session.status}</span><b>{session.title}</b></div>
      <div className="actions">
        {session.status === 'ready' && <button className="primary" disabled={busy} onClick={() => action(`/sessions/${session.id}/start`)}><Play size={16} /> Start auction</button>}
        {session.status === 'active' && session.auction_type === 'sealed' && <>
          <button className="outline" disabled={busy} onClick={() => action(`/sessions/${session.id}/advance`, { force: false })}>Close round / advance</button>
          <button className="danger" disabled={busy} onClick={() => action(`/sessions/${session.id}/advance`, { force: true })}>Force advance round</button></>}
        {session.status === 'active' && <button className="danger" disabled={busy} onClick={() => confirmDo('End the auction now? Unfinished groups will close with their current outcome.', `/sessions/${session.id}/end`)}><Square size={15} /> End now</button>}
        <button className="outline" disabled={busy} onClick={() => confirmDo('Cancel this session? Allocation and any bids are discarded and you can create a new session.', `/sessions/${session.id}/cancel`)}><XCircle size={15} /> Cancel session</button>
      </div>
      {session.status === 'active' && live && <p className="hint">Live auction is running: it closes by itself when every group has a winner or closed, or press End now.</p>}
    </div>}

    {session && overview?.groups?.length > 0 && <Monitor session={session} groups={overview.groups} />}
    {session?.status === 'completed' && <div className="notice">Auction completed — open <b>Results &amp; leaderboard</b> for the reveal and CSV download. Create a new session below to run another format.</div>}

    <div className="panel"><h3>{session && session.status !== 'completed' ? 'New session (cancel the current one first)' : 'Session configuration'}</h3>
      <div className="formgrid">
        <label>Session title<input maxLength={120} value={title} onChange={e => setTitle(e.target.value)} /></label>
        <label>Auction format<select value={format} onChange={e => changeFormat(e.target.value)}><option value="sealed">Multi-Round Sealed-Bid Reverse Auction</option><option value="english">English Reverse Auction</option><option value="dutch">Dutch Reverse Auction</option><option value="japanese">Japanese Reverse Auction</option></select></label>
        <label>Grouping mode<select value={groupMode} onChange={e => setGroupMode(e.target.value)}><option value="groups">Target number of groups</option><option value="size">Target students per group</option></select></label>
        <label>{groupMode === 'groups' ? 'Target groups (G)' : 'Students per group (k)'}<input type="number" min="1" max="100" value={target} onChange={e => setTarget(+e.target.value)} /></label>
        {format === 'sealed' && <><label>Total rounds (N)<input type="number" min="1" max="10" value={rounds} onChange={e => setRounds(+e.target.value)} /></label><label>Round time (seconds)<input type="number" min="15" value={roundSeconds} onChange={e => setRoundSeconds(+e.target.value)} /></label><label>Minimum decrement (% of ceiling)<input type="number" min="0.1" step="0.1" value={delta} onChange={e => setDelta(+e.target.value)} /></label></>}
        {format === 'english' && <label>Auction duration (seconds)<input type="number" min="15" value={roundSeconds} onChange={e => setRoundSeconds(+e.target.value)} /></label>}
        {(format === 'dutch' || format === 'japanese') && <label>Price units<select value={basis} onChange={e => changeBasis(e.target.value as any)}><option value="percent">% of each group's ceiling (recommended)</option><option value="absolute">Fixed ₹ amounts</option></select></label>}
        {format === 'dutch' && <><label>Starting offer ({unit})<input type="number" min="1" value={opening} onChange={e => setOpening(+e.target.value)} /></label><label>Offer increment ({unit})<input type="number" min="0.1" step="any" value={step} onChange={e => setStep(+e.target.value)} /></label><label>Maximum offer ({unit})<input type="number" min="1" value={maxPrice} onChange={e => setMaxPrice(+e.target.value)} /></label><label>Seconds per increase<input type="number" min="2" value={stepSeconds} onChange={e => setStepSeconds(+e.target.value)} /></label></>}
        {format === 'japanese' && <><label>Price decrement per level ({unit})<input type="number" min="0.1" step="any" value={step} onChange={e => setStep(+e.target.value)} /></label><label>Seconds per price level<input type="number" min="2" value={stepSeconds} onChange={e => setStepSeconds(+e.target.value)} /></label></>}
      </div>
      {format === 'dutch' && <p className="hint">Every group has a different ceiling price, so percentages keep the clock fair across groups. Supplier costs are 60–82% of the ceiling, so an offer clock that starts near 50% and rises 1% per interval reaches costs in about 10–30 steps. The offer never exceeds a group's ceiling. The maximum offer stays open for one full interval before the group closes.</p>}
      {format === 'japanese' && <p className="hint">The clock starts at each group's ceiling and falls each level. Suppliers must press Stay at every level; silence counts as dropping out. Suppliers whose cost is above the next price are removed. If all remaining suppliers are priced out together, the one who confirmed first at the last level wins.</p>}
      <div className="actions"><button className="primary" disabled={!canCreate} onClick={create}><Play size={16} /> Create session &amp; allocate</button></div>
      <p className="hint">Students are randomly allocated; each group has one buyer and the remaining members are suppliers. At least two students must have registered.</p>
    </div>
  </>;
}
