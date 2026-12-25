import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Db } from './db/index.js';

/** Route -> stable action id. Only mapped routes are logged. */
const ACTIONS: Record<string, string> = {
  'POST /api/auth/login': 'auth.login', 'POST /api/auth/logout': 'auth.logout', 'POST /api/auth/password': 'auth.password',
  'POST /api/auth/setup': 'auth.setup', 'POST /api/auth/accept-invite': 'auth.acceptInvite', 'POST /api/auth/reset-password': 'auth.resetPassword',
  'DELETE /api/auth/sessions/:id': 'auth.endSession',
  'POST /api/devices/:id/commands': 'device.command', 'PATCH /api/devices/:id': 'device.move',
  'POST /api/rooms': 'room.add', 'PATCH /api/rooms/:id': 'room.rename', 'DELETE /api/rooms/:id': 'room.delete',
  'POST /api/home/mode': 'home.mode', 'POST /api/quick-actions/:id/run': 'quick.run',
  'POST /api/security/arm': 'security.arm', 'POST /api/security/disarm': 'security.disarm', 'POST /api/security/siren': 'security.siren',
  'PATCH /api/automations/:id': 'automation.toggle', 'POST /api/automations/:id/run': 'automation.run',
  'PUT /api/integrations/:id/credentials': 'integration.credentials', 'DELETE /api/integrations/:id/credentials': 'integration.remove',
  'POST /api/live/irrigation/schedules': 'irrigation.schedule.create', 'PATCH /api/live/irrigation/schedules/:id': 'irrigation.schedule.update', 'DELETE /api/live/irrigation/schedules/:id': 'irrigation.schedule.delete', 'PUT /api/live/irrigation/automation-settings': 'irrigation.weather.settings', 'PUT /api/live/home-location': 'home.location.update', 'POST /api/admin/backup': 'backup.export',
  'POST /api/integrations/lifesmart/agent-token': 'integration.agentToken', 'DELETE /api/integrations/lifesmart/agent-token': 'integration.agentTokenRevoke',
  'POST /api/live/devices/:id/commands': 'live.command', 'POST /api/live/security/mode': 'security.mode', 'PUT /api/live/security/config': 'security.config', 'POST /api/live/security/alarm/stop': 'security.alarmStop', 'PATCH /api/live/devices/:id/meta': 'device.meta', 'POST /api/mode': 'mode.switch', 'PUT /api/live/capabilities/:cap': 'live.capability', 'POST /api/demo/reset': 'demo.reset',
  'PATCH /api/members/:id': 'member.update', 'POST /api/members/:id/block': 'member.block', 'POST /api/members/:id/unblock': 'member.unblock',
  'DELETE /api/members/:id': 'member.revoke', 'POST /api/members/:id/reset-link': 'member.resetLink',
  'POST /api/invitations': 'invite.create', 'DELETE /api/invitations/:id': 'invite.revoke',
};

/** Only these request-body keys may be copied into the log. Passwords and tokens are never among them. */
const META_KEYS = ['kind', 'type', 'on', 'value', 'role', 'mode', 'enabled', 'roomId', 'zoneId', 'minutes', 'zone', 'email', 'grants', 'denies', 'roomIds'];
const SENSITIVE = /pass|token|secret|key/i;

export function safeMeta(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== 'object') return {};
  const out: Record<string, unknown> = {};
  for (const k of META_KEYS) {
    const v = (body as Record<string, unknown>)[k];
    if (v !== undefined && !SENSITIVE.test(k) && (typeof v !== 'string' || v.length <= 80)) out[k] = v;
  }
  return out;
}

export function registerAudit(app: FastifyInstance, db: Db) {
  app.addHook('onResponse', async (req: FastifyRequest, reply) => {
    const action = ACTIONS[`${req.method} ${req.routeOptions.url}`];
    const p = req.principal;
    // Anonymous demo visitors are not logged; failed sign-ins and account tokens are.
    if (!action || (!p && !action.startsWith('auth.') && !action.startsWith('invite'))) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const status = reply.statusCode;
    const result = status < 400 ? 'ok' : status === 403 || status === 401 || status === 429 ? 'denied' : 'error';
    const params = req.params as { id?: string } | undefined;
    const target = params?.id ?? (action === 'auth.login' ? String(body.email ?? '').slice(0, 120) : null);
    try {
      // A failed sign-in has no session; attribute it to the account's home so its owner can see attempts.
      let who = p ? { homeId: p.homeId, userId: p.userId, name: p.name } : null;
      if (!who && action === 'auth.login' && typeof body.email === 'string') {
        const [u] = await db.query<{ home_id: string; id: string; name: string }>(
          'select m.home_id, u.id, u.name from users u join memberships m on m.user_id = u.id where lower(u.email) = $1 limit 1', [body.email.trim().toLowerCase()]);
        if (u) who = { homeId: u.home_id, userId: u.id, name: u.name };
      }
      await db.query(
        'insert into audit_log (home_id, user_id, user_name, action, target, result, mode, meta) values ($1,$2,$3,$4,$5,$6,$7,$8)',
        [who?.homeId ?? null, who?.userId ?? null, who?.name ?? null, action, target, result, p?.mode ?? 'demo', JSON.stringify(safeMeta(body))]);
    } catch (e) {
      req.log.error({ err: e }, 'audit write failed'); // logging must never break a request
    }
  });
}
