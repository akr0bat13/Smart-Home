import { useState } from 'react';
import { useT } from '../shared/i18n';
import { Card } from '../shared/ui';

/** Owner only. The server encrypts every table with the passphrase and hands the file over; nothing is stored there. */
export function BackupCard() {
  const { t } = useT();
  const [pass, setPass] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const download = async () => {
    setMsg(null);
    const res = await fetch('/api/admin/backup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ passphrase: pass }), credentials: 'same-origin' }).catch(() => null);
    if (!res?.ok) return setMsg({ ok: false, text: t('backup.fail') });
    const url = URL.createObjectURL(await res.blob());
    const a = Object.assign(document.createElement('a'), { href: url, download: `smart-home-${new Date().toISOString().slice(0, 10)}.shbak` });
    a.click(); URL.revokeObjectURL(url);
    setPass(''); setMsg({ ok: true, text: t('backup.done') });
  };
  return (
    <Card title={t('backup.title')}>
      <p className="muted">{t('backup.hint')}</p>
      <label className="field"><span>{t('backup.pass')}</span>
        <input type="password" autoComplete="new-password" value={pass} onChange={(e) => setPass(e.target.value)} /></label>
      <button type="button" className="btn" disabled={pass.length < 12} onClick={() => void download()}>{t('backup.download')}</button>
      {msg && <p className="field-hint" data-invalid={!msg.ok} role="status">{msg.text}</p>}
    </Card>
  );
}
