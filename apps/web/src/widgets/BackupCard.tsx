import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../shared/api/client';
import { useT } from '../shared/i18n';
import { Card } from '../shared/ui';

const stamp = (d: Date) => { const p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`; };

/** Owner only. The server encrypts every table with the passphrase and hands the file over; nothing is stored there. */
export function BackupCard() {
  const { t, lang } = useT();
  const qc = useQueryClient();
  const last = useQuery({ queryKey: ['backup-last'], queryFn: api.lastBackup, retry: false });
  const [pass, setPass] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const download = async () => {
    if (busy) return;
    setBusy(true); setMsg(null);
    try {
      const res = await fetch('/api/admin/backup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ passphrase: pass }), credentials: 'same-origin' }).catch(() => null);
      if (!res) return setMsg({ ok: false, text: t('backup.failNet') });
      if (!res.ok) return setMsg({ ok: false, text: t(res.status === 401 || res.status === 403 ? 'backup.failDenied' : res.status === 400 ? 'backup.failPass' : 'backup.failServer') });
      const name = `smart-home-${stamp(new Date())}.shbak`;
      const url = URL.createObjectURL(await res.blob());
      Object.assign(document.createElement('a'), { href: url, download: name }).click();
      URL.revokeObjectURL(url);
      setPass(''); setMsg({ ok: true, text: `${t('backup.done')} ${name}` });
      void qc.invalidateQueries({ queryKey: ['backup-last'] });
    } finally { setBusy(false); }
  };
  return (
    <Card title={t('backup.title')}>
      <p className="muted">{t('backup.hint')}</p>
      {last.data?.at && <p className="field-hint">{t('backup.last')}: {new Date(last.data.at).toLocaleString(lang === 'ru' ? 'ru-RU' : 'en-GB')}</p>}
      <label className="field"><span>{t('backup.pass')}</span>
        <input type="password" autoComplete="new-password" value={pass} disabled={busy} onChange={(e) => setPass(e.target.value)} /></label>
      <button type="button" className="btn" disabled={pass.length < 12 || busy} onClick={() => void download()}>{busy ? t('backup.busy') : t('backup.download')}</button>
      {msg && <p className="field-hint" data-invalid={!msg.ok} role="status">{msg.text}</p>}
    </Card>
  );
}
