import { money } from './util';

/**
 * Explains, in plain language, why a bid would be rejected (mirrors the server rules).
 * Returns null when the bid is acceptable. The server stays the final authority.
 */
export function validateBid(type: string, raw: string, data: any): string | null {
  if (raw === '' || raw === null || raw === undefined) return null;
  const amount = Number(raw);
  if (!Number.isFinite(amount)) return 'Enter a valid number (digits only, no commas or symbols).';
  if (amount <= 0) return 'A bid must be a positive amount.';
  const cost = data.private_cost, ceil = data.group.ceiling_price;
  if (amount < cost) return `Your bid ${money(amount)} is below your private cost ${money(cost)}. Bidding under cost would make you lose money, so the lowest bid you may place is ${money(cost)}.`;
  if (amount >= ceil) return `Your bid ${money(amount)} is not below the package ceiling price ${money(ceil)}. The buyer will not pay the ceiling or more, so bid strictly less than ${money(ceil)}.`;

  if (type === 'sealed') {
    const lim = data.bid_limit;
    if (!lim) return null;
    if (!lim.can_bid) return `You cannot bid this round: your cost ${money(cost)} is above the highest bid allowed (${money(lim.max)}). Your previous bid ${money(lim.prev_amount)} carries forward automatically.`;
    if (lim.prev_amount !== null && amount > lim.prev_amount) return `Bids cannot increase between rounds. Your previous bid was ${money(lim.prev_amount)}; bid ${money(lim.prev_amount)} or lower.`;
    if (lim.must_decrement && amount > lim.max + 1e-6) return `You were not ranked L1 last round, so you must lower your bid by at least ${money(lim.decrement)} (the minimum decrement). Your previous bid was ${money(lim.prev_amount)}, so the highest bid allowed now is ${money(lim.max)}.`;
    return null;
  }
  if (type === 'english') {
    const best = data.best_bid;
    if (best !== null && best !== undefined && amount >= best) return data.is_leading && amount === best
      ? `You already hold the lowest bid (${money(best)}). Enter a lower amount only if you want to undercut yourself.`
      : `Your bid ${money(amount)} is not below the current lowest bid ${money(best)}. In an English reverse auction every new bid must beat the lowest offer, so bid less than ${money(best)} (and at least ${money(cost)}).`;
    return null;
  }
  return null;
}
