import { useQuery } from '@tanstack/react-query';
import { api } from '../shared/api/client';
import { useT } from '../shared/i18n';

type P = { at: string; fridge: number | null; freezer: number | null };
const W = 300, H = 70;

/** 24 h of measured temperatures from what the app itself recorded; nothing is invented when there is not enough. */
export function FridgeChart({ zone }: { zone: 'fridge' | 'freezer' }) {
  const { t } = useT();
  const q = useQuery({ queryKey: ['fridge-history'], queryFn: api.fridgeHistory, refetchInterval: 300_000, retry: false });
  const pts = (q.data?.points ?? []).filter((p: P) => p[zone] != null);
  if (pts.length < 2) return <p className="muted small">{t('fridge.histEmpty')}</p>;
  const t1 = Date.now(), t0 = t1 - 24 * 3_600_000, vals = pts.map((p: P) => p[zone] as number);
  const lo = Math.min(...vals) - 1, hi = Math.max(...vals) + 1;
  const d = pts.map((p: P, i: number) => `${i ? 'L' : 'M'}${(((Date.parse(p.at) - t0) / (t1 - t0)) * W).toFixed(1)},${(H - ((p[zone] as number) - lo) / (hi - lo) * H).toFixed(1)}`).join(' ');
  return (
    <figure className="chart"><svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t('fridge.hist')} width="100%"><path d={d} fill="none" stroke="currentColor" strokeWidth="2" /></svg>
      <figcaption className="muted small">{t('fridge.hist')}: {Math.min(...vals).toFixed(1)}…{Math.max(...vals).toFixed(1)}°C</figcaption></figure>
  );
}
