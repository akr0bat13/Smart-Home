import { useState } from 'react';
import { ofType } from '../entities/device/model';
import { useHome } from '../shared/api/home';
import { useT } from '../shared/i18n';
import { plural } from '../shared/lib/format';
import { EmptyState, PageHeader } from '../shared/ui';
import { ClimateCard, ClimateSheet, sortClimate, truthOf } from '../widgets/climate';

export function Climate() {
  const { snapshot } = useHome();
  const { t, lang } = useT();
  const [openId, setOpenId] = useState<string | null>(null);
  if (!snapshot) return null;
  const list = sortClimate(ofType(snapshot, 'ac'));
  const up = list.filter((d) => truthOf(d) !== 'offline' && truthOf(d) !== 'none').length;
  const sub = !list.length ? '' : up === list.length ? t(`climate.count.${plural(lang, list.length, ['one', 'few', 'many'])}`, { n: list.length }) : t('climate.partial', { a: up, b: list.length });
  const opened = list.find((d) => d.id === openId);
  return (
    <>
      <PageHeader title={t('nav.climate')} sub={sub} />
      {!list.length ? <EmptyState text={t('climate.none')} /> : <div className="grid grid-2 appl-grid">{list.map((d) => <ClimateCard key={d.id} device={d} onOpen={() => setOpenId(d.id)} />)}</div>}
      {opened && <ClimateSheet device={opened} onClose={() => setOpenId(null)} />}
    </>
  );
}
