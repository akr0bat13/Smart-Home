import { useState } from 'react';
import { ofType } from '../entities/device/model';
import { useHome } from '../shared/api/home';
import { useT } from '../shared/i18n';
import { plural } from '../shared/lib/format';
import { EmptyState, PageHeader } from '../shared/ui';
import { ApplianceCard, ApplianceSheet, deviceDead, sortAppliances } from '../widgets/appliances';

export function Appliances() {
  const { snapshot } = useHome();
  const { t, lang } = useT();
  const [openId, setOpenId] = useState<string | null>(null);
  if (!snapshot) return null;
  const all = [...ofType(snapshot, 'fridge'), ...ofType(snapshot, 'washer')];
  const list = sortAppliances(all.filter((d) => d.availability !== 'not_connected'));
  const up = list.filter((d) => !deviceDead(d)).length;
  const status = !list.length ? t('app.none')
    : up === list.length ? t(`app.online.${plural(lang, up, ['one', 'few', 'many'])}`, { n: up })
    : t('app.partial', { a: up, b: list.length });
  const opened = list.find((d) => d.id === openId);
  return (
    <>
      <PageHeader title={t('nav.appliances')} sub={status} />
      {!list.length ? <EmptyState text={t('app.none')} /> : (
        <div className="grid grid-2 appl-grid">{list.map((d) => <ApplianceCard key={d.id} device={d} onOpen={() => setOpenId(d.id)} />)}</div>)}
      {opened && <ApplianceSheet device={opened} onClose={() => setOpenId(null)} />}
    </>
  );
}
