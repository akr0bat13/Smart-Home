import { Link } from 'react-router-dom';
import { ChevronRight, PanelTop, Sun } from 'lucide-react';
import { useHome } from '../shared/api/home';
import { useT } from '../shared/i18n';
import { fmtTime } from '../shared/lib/format';
import { Card, NoAccess, PageHeader } from '../shared/ui';
import { HourlyChart } from '../widgets/charts';

/** Read-only solar monitoring. Only what the gateway really reports is shown; a missing value is a dash, never 0. */
export function Energy() {
  const { snapshot, stale } = useHome();
  const { t, lang } = useT();
  if (!snapshot) return null;
  const e = snapshot.energy;
  const sol = snapshot.integrations.find((i) => i.id === 'solarcloud');
  const canOpen = snapshot.access.permissions.includes('integrations.view');
  const fail = sol?.status === 'error';
  const status = !e ? (fail ? 'err' : 'none') : fail ? 'err' : stale ? 'stale' : 'ok';
  const old = status === 'err' || status === 'stale';
  const num = (n: number, d = 1) => n.toLocaleString(lang === 'ru' ? 'ru-RU' : 'en-GB', { minimumFractionDigits: d, maximumFractionDigits: d });
  const kw = (v: number | null | undefined) => (typeof v !== 'number' || !Number.isFinite(v) ? null : v < 1 && v > 0 ? `${num(v * 1000, 0)} ${t('energy.w')}` : `${num(v)} ${t('energy.kw')}`);
  const kwh = (v: number | null | undefined) => (typeof v !== 'number' || !Number.isFinite(v) ? null : `${num(v)} ${t('energy.kwh')}`);
  const series = e?.hourly.map((h) => ({ ...h, consumptionKw: null })) ?? [];
  const hasChart = series.some((h) => h.generationKw !== null);
  if (!e && !snapshot.access.permissions.includes('energy.view')) return <NoAccess title={t('nav.energy')} />;
  const at = sol?.lastSyncAt ? fmtTime(sol.lastSyncAt, lang) : null;
  return (
    <div className="energy">
      <PageHeader title={t('nav.energy')} />
      <p className={`status-line g-status st-${status}`}><span className={`dot dot-${status === 'ok' ? 'good' : status === 'none' ? 'off' : 'warn'}`} aria-hidden />{t(`energy.st.${status}`)}</p>
      {!e ? (
        <Card className="en-empty">
          <div className="en-station"><span className="g-icon"><PanelTop size={34} aria-hidden /></span>
            <div><h2>{t('energy.station')}</h2><p className="muted">{t('energy.notConnected')}</p></div></div>
          <p className="muted">{t('energy.afterConnect')}</p>
          {canOpen && <Link to="/settings/integrations" className="btn btn-ghost en-link">{t('integrations.title')}<ChevronRight size={18} aria-hidden /></Link>}
        </Card>
      ) : (
        <>
          {old && <p className="note">{t('energy.lastKnown')}</p>}
          <div className="grid grid-2 en-tiles">
            <Card className="en-card"><div className="en-title"><Sun size={26} aria-hidden /><h2>{t('energy.solarGen')}</h2></div>
              <strong className="en-val">{kw(e.generationKw) ?? t('energy.noData')}</strong><span className="muted">{t('energy.power')}</span></Card>
            <Card className="en-card"><div className="en-title"><Sun size={26} aria-hidden /><h2>{t('energy.produced')}</h2></div>
              <strong className="en-val">{kwh(e.today.generationKwh) ?? t('energy.noData')}</strong></Card>
          </div>
          {hasChart && <Card title={t('energy.chartTitle')}><HourlyChart data={series} /></Card>}
          {(sol || at) && <p className="muted small">{[sol?.name, at && t('energy.updated', { time: at })].filter(Boolean).join(' · ')}</p>}
        </>
      )}
    </div>
  );
}
