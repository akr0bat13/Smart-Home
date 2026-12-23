import type { Db } from '../db/index.js';
import { CATEGORIES, type PushCategory, type PushMsg, type Recipient, lockText, wants } from './rules.js';

export type Sender = (token: string, m: { title: string; body: string; data: Record<string, string>; channel: string }) => Promise<'ok' | 'invalid' | 'error'>;

export class PushService {
  constructor(private db: Db, private send: Sender | null) {}
  get enabled() { return !!this.send; }

  async register(userId: string, sessionId: string, token: string, platform = 'android') {
    await this.db.query(`insert into push_devices (user_id, session_id, token, platform) values ($1,$2,$3,$4)
      on conflict (token) do update set user_id = excluded.user_id, session_id = excluded.session_id, platform = excluded.platform, updated_at = now(), revoked_at = null`, [userId, sessionId, token, platform]);
  }
  /** The signed-in user can only revoke their own token. */
  async unregister(userId: string, token: string) { await this.db.query('update push_devices set revoked_at = now() where user_id = $1 and token = $2', [userId, token]); }

  async prefs(userId: string) {
    const [r] = await this.db.query<{ categories: Partial<Record<PushCategory, boolean>>; hide_on_lock: boolean }>('select categories, hide_on_lock from push_prefs where user_id = $1', [userId]);
    const categories = Object.fromEntries((Object.keys(CATEGORIES) as PushCategory[]).map((c) => [c, r?.categories?.[c] ?? CATEGORIES[c].on])) as Record<PushCategory, boolean>;
    return { categories, hideOnLock: r?.hide_on_lock ?? true, serverReady: this.enabled };
  }
  async setPrefs(userId: string, p: { categories: Partial<Record<PushCategory, boolean>>; hideOnLock: boolean }) {
    await this.db.query('insert into push_prefs (user_id, categories, hide_on_lock) values ($1,$2,$3) on conflict (user_id) do update set categories = excluded.categories, hide_on_lock = excluded.hide_on_lock', [userId, JSON.stringify(p.categories), p.hideOnLock]);
  }

  /** Never throws: a notification must not break the event that caused it. One push per (user, key). */
  async notify(homeId: string, m: PushMsg): Promise<void> {
    if (!this.send) return;
    try {
      const rows = await this.db.query<{ id: string; token: string; user_id: string; role: Recipient['role']; grants: string[]; denies: string[]; categories: Recipient['categories'] | null; hide_on_lock: boolean | null }>(
        `select d.id, d.token, d.user_id, m.role, m.grants, m.denies, p.categories, p.hide_on_lock
           from push_devices d
           join sessions s on s.id = d.session_id and s.revoked_at is null and s.expires_at > now() and s.mode = 'live'
           join users u on u.id = d.user_id and u.status = 'active'
           join memberships m on m.user_id = u.id and m.home_id = $1 and (m.expires_at is null or m.expires_at > now())
           left join push_prefs p on p.user_id = d.user_id
          where d.revoked_at is null`, [homeId]);
      const byUser = new Map<string, boolean>();
      for (const r of rows) {
        const rec: Recipient = { userId: r.user_id, role: r.role, grants: r.grants, denies: r.denies, categories: r.categories ?? {}, hideOnLock: r.hide_on_lock ?? true };
        if (!wants(rec, m.category)) continue;
        if (!byUser.has(r.user_id)) byUser.set(r.user_id, (await this.db.query('insert into push_sent (user_id, key) values ($1,$2) on conflict do nothing returning 1', [r.user_id, m.key])).length > 0);
        if (!byUser.get(r.user_id)) continue; // already sent to this user (restart, repeated event)
        const t = lockText(m, rec.hideOnLock);
        const res = await this.send(r.token, { ...t, data: { link: m.link, category: m.category, key: m.key }, channel: CATEGORIES[m.category].channel });
        if (res === 'invalid') await this.db.query('update push_devices set revoked_at = now() where id = $1', [r.id]);
      }
    } catch { /* logged by the caller's own error path; the event itself is already stored */ }
  }
}
