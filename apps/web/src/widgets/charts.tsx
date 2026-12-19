import type { EnergySnapshot } from '@smart-home/shared';
import { useT } from '../shared/i18n';
import { fmtDay } from '../shared/lib/format';

const W = 640, H = 220, PAD = { l: 34, r: 8, t: 10, b: 24 };
const iw = W - PAD.l - PAD.r, ih = H - PAD.t - PAD.b;

function niceMax(v: number) { return Math.max(1, Math.ceil(v)); }

function Axes({ max, unit, ticks }: { max: number; unit: string; ticks: { x: number; label: string }[] }) {
  return (
    <g className="chart-axes" fontSize="11">
      {[0, 0.5, 1].map((f) => (
        <g key={f}>
          <line x1={PAD.l} x2={W - PAD.r} y1={PAD.t + ih * (1 - f)} y2={PAD.t + ih * (1 - f)} />
          <text x={PAD.l - 6} y={PAD.t + ih * (1 - f) + 4} textAnchor="end">{Math.round(max * f * 10) / 10}</text>
        </g>
      ))}
      <text x={PAD.l} y={8} textAnchor="start">{unit}</text>
      {ticks.map((tk) => <text key={tk.label} x={PAD.l + tk.x * iw} y={H - 6} textAnchor="middle">{tk.label}</text>)}
    </g>
  );
}

/** Today: generation (area) vs consumption (line) by hour, in kW. */
export function HourlyChart({ data }: { data: EnergySnapshot['hourly'] }) {
  const { t } = useT();
  const max = niceMax(Math.max(...data.map((d) => Math.max(d.generationKw ?? 0, d.consumptionKw ?? 0))));
  const pts = (key: 'generationKw' | 'consumptionKw') =>
    data.filter((d) => d[key] !== null).map((d) => [PAD.l + ((d.hour + 0.5) / 24) * iw, PAD.t + ih * (1 - (d[key] as number) / max)] as const);
  const line = (p: (readonly [number, number])[]) => p.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join('');
  const gen = pts('generationKw'), cons = pts('consumptionKw');
  const last = gen.at(-1);
  const base = PAD.t + ih;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label={t('energy.chartToday')}>
      <Axes max={max} unit="kW" ticks={[0, 6, 12, 18].map((h) => ({ x: h / 24, label: `${h}:00` }))} />
      {gen.length > 0 && last && <path d={`${line(gen)}L${last[0]},${base}L${gen[0]![0]},${base}Z`} className="chart-area-gen" />}
      <path d={line(gen)} className="chart-line-gen" />
      <path d={line(cons)} className="chart-line-cons" />
    </svg>
  );
}

/** Last 30 days: paired bars of generation and consumption in kWh. */
export function DailyChart({ data }: { data: EnergySnapshot['daily'] }) {
  const { t, lang } = useT();
  const max = niceMax(Math.max(...data.map((d) => Math.max(d.generationKwh, d.consumptionKwh))));
  const slot = iw / data.length;
  const bar = (v: number) => (v / max) * ih;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label={t('energy.chartMonth')}>
      <Axes max={max} unit="kWh" ticks={[0, 10, 20, 29].map((i) => ({ x: (i + 0.5) / data.length, label: fmtDay(`${data[i]!.date}T12:00:00Z`, lang) }))} />
      {data.map((d, i) => (
        <g key={d.date}>
          <rect className="bar-gen" x={PAD.l + i * slot + slot * 0.1} width={slot * 0.38} y={PAD.t + ih - bar(d.generationKwh)} height={bar(d.generationKwh)} rx="1.5" />
          <rect className="bar-cons" x={PAD.l + i * slot + slot * 0.5} width={slot * 0.38} y={PAD.t + ih - bar(d.consumptionKwh)} height={bar(d.consumptionKwh)} rx="1.5" />
        </g>
      ))}
    </svg>
  );
}

/** Power flow: solar and grid feed the house; export goes back to the grid. */
export function PowerFlow({ e }: { e: EnergySnapshot }) {
  const { t } = useT();
  const gridKw = e.importKw > 0 ? e.importKw : e.exportKw;
  const node = (x: number, y: number, label: string, kw: number, cls: string) => (
    <g transform={`translate(${x},${y})`}>
      <circle r="42" className={`flow-node ${cls}`} />
      <text y="-4" textAnchor="middle" className="flow-kw">{kw.toFixed(1)}</text>
      <text y="14" textAnchor="middle" className="flow-label">{label}</text>
    </g>
  );
  return (
    <svg viewBox="0 0 360 200" className="flow" role="img" aria-label={t('energy.flow')}>
      <path d="M90 60 L180 140" className={`flow-line ${e.generationKw > 0 ? 'flow-on' : ''}`} />
      <path d="M270 60 L180 140" className={`flow-line ${gridKw > 0 ? 'flow-on' : ''}`} style={{ animationDirection: e.exportKw > 0 ? 'reverse' : 'normal' }} />
      {node(70, 50, t('energy.solar'), e.generationKw, 'node-solar')}
      {node(290, 50, e.exportKw > 0 ? t('energy.exporting') : t('energy.grid'), gridKw, 'node-grid')}
      {node(180, 150, t('energy.home'), e.consumptionKw, 'node-home')}
    </svg>
  );
}
