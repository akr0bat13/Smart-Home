import { createSign } from 'node:crypto';
import type { Sender } from './service.js';

interface Account { project_id: string; client_email: string; private_key: string }
/** FCM HTTP v1 with the service account from FCM_SERVICE_ACCOUNT (JSON or base64 JSON, Railway variable only). No SDK: one signed JWT, one token, one request per message. */
export function fcmSender(raw = process.env.FCM_SERVICE_ACCOUNT, doFetch: typeof fetch = fetch): Sender | null {
  if (!raw) return null;
  let acc: Account;
  try { acc = JSON.parse(raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8')) as Account; } catch { return null; }
  if (!acc.project_id || !acc.client_email || !acc.private_key) return null;
  let cached: { token: string; until: number } | null = null;
  const b64 = (o: object | Buffer) => Buffer.from(o instanceof Buffer ? o : JSON.stringify(o)).toString('base64url');
  const accessToken = async () => {
    if (cached && cached.until > Date.now() + 60_000) return cached.token;
    const now = Math.floor(Date.now() / 1000);
    const head = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: acc.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 })}`;
    const jwt = `${head}.${b64(createSign('RSA-SHA256').update(head).sign(acc.private_key))}`;
    const res = await doFetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt }), signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`fcm auth ${res.status}`);
    const j = (await res.json()) as { access_token: string; expires_in: number };
    cached = { token: j.access_token, until: Date.now() + j.expires_in * 1000 };
    return cached.token;
  };
  return async (token, m) => {
    try {
      const res = await doFetch(`https://fcm.googleapis.com/v1/projects/${acc.project_id}/messages:send`, {
        method: 'POST', headers: { authorization: `Bearer ${await accessToken()}`, 'content-type': 'application/json' }, signal: AbortSignal.timeout(10_000),
        body: JSON.stringify({ message: { token, notification: { title: m.title, body: m.body }, data: m.data, android: { priority: m.channel === 'security' ? 'HIGH' : 'NORMAL', notification: { channel_id: m.channel } } } }),
      });
      if (res.ok) return 'ok';
      return res.status === 404 || res.status === 400 ? 'invalid' : 'error'; // UNREGISTERED / INVALID_ARGUMENT: the token is dead
    } catch { return 'error'; }
  };
}
