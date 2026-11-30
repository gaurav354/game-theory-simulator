import { useEffect, useState } from 'react';
import { nowMs } from './api';

export const money = (v: number | null | undefined) => v === null || v === undefined ? '—' : new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(v);
export const pct = (v: number) => `${v.toFixed(2)}%`;

/** Whole seconds remaining until a server-time timestamp (ms), or null. */
export function useCountdown(target: number | string | null | undefined, active = true): number | null {
  const ts = target ? (typeof target === 'number' ? target : Date.parse(target)) : null;
  const calc = () => ts === null || !active ? null : Math.max(0, Math.ceil((ts - nowMs()) / 1000));
  const [v, setV] = useState<number | null>(calc);
  useEffect(() => { setV(calc()); if (ts === null || !active) return; const t = setInterval(() => setV(calc()), 250); return () => clearInterval(t); }, [ts, active]);
  return v;
}
export const fmtTime = (s: number | null) => s === null ? '—' : s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor(s % 3600 / 60)}m` : s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : `${s}s`;

export function Stat({ label, value, tone }: { label: string; value: any; tone?: string }) {
  return <div className={'stat' + (tone ? ' ' + tone : '')}><span>{label}</span><b>{value}</b></div>;
}
export const FORMAT_NAME: Record<string, string> = { sealed: 'Multi-round sealed-bid', english: 'English reverse', dutch: 'Dutch reverse', japanese: 'Japanese reverse' };
