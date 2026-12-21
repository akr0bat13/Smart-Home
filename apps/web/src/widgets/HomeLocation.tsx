import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api } from '../shared/api/client';
import { useHome } from '../shared/api/home';
import { useT } from '../shared/i18n';
import { BottomSheet, Card } from '../shared/ui';
import { UnsavedGuard } from '../shared/ui/UnsavedGuard';

/** Where the house is. Everyone with weather view sees it; only weather.manage can change it. */
export function HomeLocation() {
  const { t } = useT();
  const { snapshot } = useHome();
  const qc = useQueryClient();
  const perms = snapshot?.access.permissions ?? [];
  const q = useQuery({ queryKey: ['home-location'], queryFn: api.homeLocation, enabled: perms.includes('irrigation.weather.view'), retry: false });
  const canEdit = perms.includes('irrigation.weather.manage');
  const [f, setF] = useState({ name: '', latitude: '', longitude: '', timezone: 'Asia/Bangkok' });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const loc = q.data?.location;
  const saved = loc ? { name: loc.name, latitude: String(loc.latitude), longitude: String(loc.longitude), timezone: loc.timezone } : null;
  const dirty = !!saved && JSON.stringify(saved) !== JSON.stringify(f);
  useEffect(() => { if (loc) setF({ name: loc.name, latitude: String(loc.latitude), longitude: String(loc.longitude), timezone: loc.timezone }); }, [loc]);
  if (!perms.includes('irrigation.weather.view')) return null;
  const body = () => ({ name: f.name.trim(), latitude: Number(f.latitude), longitude: Number(f.longitude), timezone: f.timezone.trim() });
  const bad = !body().name || f.latitude === '' || f.longitude === '' || !Number.isFinite(body().latitude) || !Number.isFinite(body().longitude);
  const run = (save: boolean) => { setBusy(true); return (save ? api.saveHomeLocation(body()).then(() => qc.invalidateQueries({ queryKey: ['home-location'] }).then(() => qc.invalidateQueries({ queryKey: ['live-weather'] }))).then(() => ({ ok: true, text: t('loc.saved') })) : api.checkHomeLocation(body()).then((r) => ({ ok: r.ok, text: r.ok ? t('loc.ok') : t('loc.fail') })))
    .catch(() => ({ ok: false, text: t('loc.invalid') })).then(setMsg).finally(() => { setBusy(false); setConfirm(false); }); };
  const field = (k: keyof typeof f, label: string) => (
    <label className="field"><span>{label}</span>
      <input value={f[k]} disabled={!canEdit} inputMode={k === 'latitude' || k === 'longitude' ? 'decimal' : 'text'} onChange={(e) => { setMsg(null); setF({ ...f, [k]: e.target.value }); }} /></label>
  );
  return (
    <Card>
      <UnsavedGuard dirty={dirty} />
      {!loc && !q.isLoading && <p className="muted">{t('loc.none')}</p>}
      {loc?.source === 'home_assistant' && <p className="muted">{t('loc.fromHa')}</p>}
      {field('name', t('loc.name'))}{field('latitude', t('loc.lat'))}{field('longitude', t('loc.lon'))}{field('timezone', t('loc.tz'))}
      {canEdit && <div className="ctl-row"><button type="button" className="btn btn-quiet" disabled={bad || busy} onClick={() => void run(false)}>{t('loc.check')}</button>
        {dirty && <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => { setMsg(null); setF(saved!); }}>{t('sched.cancel')}</button>}
        <button type="button" className="btn" disabled={bad || busy || !dirty} onClick={() => setConfirm(true)}>{t('loc.save')}</button></div>}
      {confirm && (
        <BottomSheet title={t('loc.confirm')} onClose={() => setConfirm(false)}>
          <p className="muted">{t('loc.warn')}</p>
          <div className="sheet-actions">
            <button type="button" className="btn btn-lg" onClick={() => setConfirm(false)}>{t('sched.cancel')}</button>
            <button type="button" className="btn btn-primary btn-lg" disabled={busy} onClick={() => void run(true)}>{t('loc.save')}</button>
          </div>
        </BottomSheet>
      )}
      {msg && <p className="field-hint" data-invalid={!msg.ok} role="status">{msg.text}</p>}
      <p className="muted">{t('loc.hint')}</p>
    </Card>
  );
}
