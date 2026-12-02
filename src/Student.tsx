import { Stat, money, useCountdown, fmtTime } from './util';
import { validateBid } from './validate';

function FieldError({ text }: { text: string | null }) {
  return text ? <div className="field-error" role="alert"><b>Not allowed:</b> {text}</div> : null;
}

export default function Student({ session, data, userId, busy, bid, setBid, bidError, setBidError, submit, liveBid, accept, japaneseDecision }: any) {
  const t = session?.auction_type;
  const next = useCountdown(data?.next_change_at, !!data?.next_change_at);
  const left = useCountdown(session?.deadline, session?.status === 'active');
  if (!session) return <div className="panel">Your professor has not created an auction session yet. This page updates automatically.</div>;
  if (!data) return <div className="panel">You are registered, but you were not part of the group allocation for the current session (you registered after the professor created it). Ask your professor to re-create the session, or wait for the next one.</div>;
  const g = data.group, live = session.status === 'active', done = session.status === 'completed';
  const price = data.current_price ?? g.current_price;
  const decided = !!g.winner_user_id || data.closed;
  const liveErr = (t === 'sealed' || t === 'english') && data.role === 'supplier' ? validateBid(t, bid, data) : null;
  const shownErr = liveErr || bidError;
  // Never send a bid we already know is invalid: show the reason instead.
  const guarded = (fn: () => void) => () => { if (liveErr) { setBidError(liveErr); return; } fn(); };

  const stats = t === 'sealed'
    ? [['Your group', g.group_no], ['Your role', data.role], ['Round', `${session.current_round}/${session.total_rounds}`], ['Time remaining', live ? fmtTime(left) : '—']]
    : t === 'english'
      ? [['Your group', g.group_no], ['Your role', data.role], ['Lowest bid', money(data.best_bid)], ['Time remaining', live ? fmtTime(left) : '—']]
      : t === 'dutch'
        ? [['Your group', g.group_no], ['Your role', data.role], ['Buyer offer', money(price)], ['Next increase in', decided ? '—' : fmtTime(next)]]
        : [['Your group', g.group_no], ['Your role', data.role], ['Clock price', money(price)], ['Next level in', decided ? '—' : fmtTime(next)]];

  const banner = () => {
    if (t === 'sealed' || !(decided || done)) return null;
    if (data.winner_is_me) return <div className="notice win">🏆 You won this contract at {money(g.winner_amount)}. Your contribution: {money(g.winner_amount - data.private_cost)}.</div>;
    if (g.winner_user_id) return <div className="notice">Another supplier in your group won at {money(g.winner_amount)}.</div>;
    return <div className="notice">This group closed without a winner.</div>;
  };

  return <>
    <div className="stats">{stats.map(([l, v]: any) => <Stat key={l} label={l} value={v} />)}</div>
    {banner()}
    {done && t === 'sealed' && <div className="notice">The auction is complete. Open the Results tab for the final outcome.</div>}
    {done && t !== 'sealed' && <div className="notice">The auction is complete. Open the Results tab for the full reveal.</div>}
    <div className="panel">
      <div className="sessionline"><div><div className="eyebrow">PROCUREMENT PACKAGE</div><h2>{g.item_name}</h2></div><div className="price">{money(g.ceiling_price)}<small>Ceiling price</small></div></div>
      {session.status === 'ready' && <div className="notice">Allocated. The professor has not started the auction yet — this page will update by itself.</div>}

      {data.role === 'buyer' ? <>
        <div className="notice">You are the <b>buyer</b>. Supplier names, private costs and rival bid prices stay hidden while the auction is live.</div>
        {t === 'sealed' && <><h3>Bid submission status</h3><b>{data.submitted_count} / {data.supplier_count}</b> suppliers in your group have submitted this round.</>}
        {t === 'english' && <><h3>Live status</h3><p>Lowest bid so far: <b>{money(data.best_bid)}</b> · {data.bid_count} bid{data.bid_count === 1 ? '' : 's'} placed.</p></>}
        {t === 'dutch' && <><h3>Live status</h3><p>Your current offer: <b>{money(price)}</b> (maximum {money(g.max_price)}). It rises by {money(g.price_step)} every {data.step_seconds}s until a supplier accepts.</p></>}
        {t === 'japanese' && <><h3>Live status</h3><p>Clock price: <b>{money(price)}</b>, falling by {money(g.price_step)} every {data.step_seconds}s. Suppliers still in: <b>{data.active_suppliers}</b> of {data.supplier_count}.</p></>}
      </> : <>
        <div className="private-cost"><span>YOUR PRIVATE PRODUCTION COST</span><b>{money(data.private_cost)}</b></div>

        {t === 'sealed' && <>
          {live && data.bid_limit && <p className="hint">{data.bid_limit.can_bid
            ? <>Allowed bid range this round: <b>{money(data.bid_limit.min)}</b> to <b>{money(data.bid_limit.max)}</b>{data.bid_limit.max_inclusive ? '' : ' (exclusive)'}.{data.bid_limit.must_decrement ? ` You were not L1, so you must cut by at least ${money(data.bid_limit.decrement)}.` : ''}</>
            : <b>Your cost is above the highest bid you may place this round — you cannot bid, and your previous bid carries forward.</b>}</p>}
          <div className="formgrid"><label>Sealed bid (₹)<input type="number" inputMode="numeric" aria-invalid={!!shownErr} className={shownErr ? 'invalid' : ''} value={bid} onChange={e => setBid(e.target.value)} placeholder="Enter your bid" /></label></div>
          <FieldError text={shownErr} />
          <div className="actions"><button className="primary" disabled={busy || !bid || !live || data.has_submitted} onClick={guarded(submit)}>{data.has_submitted ? 'Bid submitted' : 'Submit sealed bid'}</button></div>
          <p className="hint">One bid per round. It must respect the cost floor, the ceiling, no-increase and minimum-decrement rules.</p>
          <h3>Your private rank</h3><b>{data.rank_label || 'Not yet ranked'}</b>
          {data.own_bids?.length > 0 && <p className="hint">Your bids: {data.own_bids.map((x: any) => `R${x.round_no}: ${money(x.amount)}`).join(' · ')}</p>}
        </>}

        {t === 'english' && <>
          <h3>Live lowest bid</h3>
          <div className={'private-cost' + (data.is_leading ? ' leading' : '')}><span>{data.is_leading ? 'YOU HOLD THE LOWEST BID' : 'BEST COMPETING OFFER'}</span><b>{data.best_bid === null ? 'No bids yet' : money(data.best_bid)}</b></div>
          {data.my_best !== null && data.my_best !== undefined && <p className="hint">Your best bid so far: {money(data.my_best)}{data.is_leading ? ' — you are currently winning.' : ' — someone has undercut you.'}</p>}
          <div className="formgrid"><label>Your lower bid (₹)<input type="number" inputMode="numeric" aria-invalid={!!shownErr} className={shownErr ? 'invalid' : ''} value={bid} onChange={e => setBid(e.target.value)} placeholder={data.best_bid ? `Below ${Math.round(data.best_bid)}` : 'Enter an offer'} /></label></div>
          <FieldError text={shownErr} />
          <div className="actions"><button className="primary" disabled={busy || !bid || !live} onClick={guarded(liveBid)}>Submit lower bid</button></div>
          <p className="hint">Must be below the best offer, below the ceiling and at or above your cost. Rivals see only the price, never who bid it.</p>
        </>}

        {t === 'dutch' && <>
          <div className="private-cost"><span>CURRENT BUYER OFFER</span><b>{money(price)}</b></div>
          <p className="hint">The offer rises by {money(g.price_step)} every {data.step_seconds}s (maximum {money(g.max_price)}). You can accept only when it covers your cost. The first supplier to accept wins; if you wait, someone else may take it.</p>
          {!decided && price < data.private_cost && <div className="field-error soft" role="status"><b>Why you can't accept yet:</b> the current offer {money(price)} is below your private cost {money(data.private_cost)}. The button unlocks when the offer reaches {money(data.private_cost)} or more.</div>}
          <FieldError text={bidError} />
          <div className="actions"><button className="primary" disabled={busy || !live || decided || price < data.private_cost} onClick={accept}>{price < data.private_cost ? 'Offer below your cost' : 'Accept current offer'}</button></div>
        </>}

        {t === 'japanese' && <>
          <div className="private-cost"><span>CURRENT BUYER PRICE (FALLING)</span><b>{money(price)}</b></div>
          <p className="hint">The price falls by {money(g.price_step)} every {data.step_seconds}s. Press <b>Stay</b> at every level you are willing to supply; no response by the end of a level counts as dropping out. Suppliers still in: {data.active_suppliers}/{data.supplier_count}.</p>
          {!decided && data.japanese_active && price < data.private_cost && <div className="field-error soft" role="status"><b>Why you can't stay in:</b> the clock price {money(price)} is below your private cost {money(data.private_cost)}, so you are removed automatically at the next level change.</div>}
          <FieldError text={bidError} />
          {decided ? null : !data.japanese_active ? <div className="notice">You have dropped out of this auction.</div>
            : data.japanese_responded ? <div className="notice">Response recorded for this level. Waiting for the next price…</div>
              : <div className="actions"><button className="primary" disabled={busy || !live || price < data.private_cost} onClick={() => japaneseDecision('stay')}>Stay in at {money(price)}</button><button className="danger" disabled={busy || !live} onClick={() => japaneseDecision('drop')}>Drop out</button></div>}
        </>}
      </>}
    </div>
  </>;
}
