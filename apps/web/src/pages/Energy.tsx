import { useState } from 'react';
import { useHome } from '../shared/api/home';
import { useT } from '../shared/i18n';
import { fmtNum, fmtThb } from '../shared/lib/format';
import { Card, NoAccess, PageHeader, Segmented, Stat } from '../shared/ui';
import { DailyChart, HourlyChart, PowerFlow } from '../widgets/charts';

export function Energy() {
  const { snapshot } = useHome();
  const { t, lang } = useT();
  const [range, setRange] = useState<'today' | 'month'>('today');
  if (!snapshot) return null;
  const e = snapshot.energy;
  if (!e) return <NoAccess title={t('nav.energy')} />;
  return (
    <>
      <PageHeader title={t('nav.energy')} sub={t('energy.demoNote')} />
      <div className="grid grid-2">
        <Card title={t('energy.now')}>
          <PowerFlow e={e} />
          <div className="stats">
            <Stat label={t('energy.generation')} value={fmtNum(e.generationKw)} unit="kW" />
            <Stat label={t('energy.consumption')} value={fmtNum(e.consumptionKw)} unit="kW" />
            <Stat label={t('energy.import')} value={fmtNum(e.importKw)} unit="kW" />
            <Stat label={t('energy.export')} value={fmtNum(e.exportKw)} unit="kW" />
          </div>
        </Card>
        <Card title={t('energy.totals')}>
          <table className="table">
            <thead><tr><th /><th>{t('energy.today')}</th><th>{t('energy.month')}</th></tr></thead>
            <tbody>
              <tr><th>{t('energy.generation')}</th><td>{fmtNum(e.today.generationKwh)} kWh</td><td>{fmtNum(e.month.generationKwh, 0)} kWh</td></tr>
              <tr><th>{t('energy.consumption')}</th><td>{fmtNum(e.today.consumptionKwh)} kWh</td><td>{fmtNum(e.month.consumptionKwh, 0)} kWh</td></tr>
              <tr><th>{t('energy.import')}</th><td>{fmtNum(e.today.importKwh)} kWh</td><td>—</td></tr>
              <tr><th>{t('energy.export')}</th><td>{fmtNum(e.today.exportKwh)} kWh</td><td>—</td></tr>
              <tr><th>{t('energy.cost')}</th><td>—</td><td>{fmtThb(e.month.costThb, lang)}</td></tr>
            </tbody>
          </table>
        </Card>
      </div>
      <Card className="mt" title={t('energy.history')} action={
        <Segmented label={t('energy.history')} value={range} onChange={setRange}
          options={[{ value: 'today', label: t('energy.today') }, { value: 'month', label: t('energy.days30') }]} />
      }>
        {range === 'today' ? <HourlyChart data={e.hourly} /> : <DailyChart data={e.daily} />}
        <div className="legend">
          <span><i className="dot dot-gen" />{t('energy.generation')}</span>
          <span><i className="dot dot-cons" />{t('energy.consumption')}</span>
        </div>
      </Card>
    </>
  );
}
