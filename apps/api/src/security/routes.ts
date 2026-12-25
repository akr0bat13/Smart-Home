import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Permission } from '@smart-home/shared';
import { AuthError } from '../auth/service.js';
import { HttpError } from '../routes.js';
import { configSchema } from './rules.js';
import { PreflightError, type SecurityService } from './service.js';

type P = NonNullable<FastifyRequest['principal']>;
/** Live-mode security API. Viewing, arming, disarming, configuring and the journal each have their own permission; all are checked here, never in the browser. */
export function registerSecurityRoutes(app: FastifyInstance, d: { svc: SecurityService; needUser: (req: FastifyRequest, p: Permission) => P; has: (req: FastifyRequest, p: Permission) => boolean }) {
  const { svc } = d;
  const live = (req: FastifyRequest, perm: Permission) => { const p = d.needUser(req, perm); if (p.mode !== 'live') throw new HttpError(409, 'not_live'); return p; };

  app.get('/api/live/security', async (req) => { const p = live(req, 'security.view'); return svc.view(p.homeId, p.userId); });

  app.post('/api/live/security/mode', async (req, reply) => {
    const b = z.object({ mode: z.enum(['home', 'away', 'night']), force: z.boolean().optional(), exclude: z.array(z.string().min(1).max(100)).max(40).optional() }).strict().parse(req.body);
    const p = live(req, 'security.view');
    const cur = (await svc.view(p.homeId, p.userId)).mode;
    if (cur !== b.mode) { // leaving an armed mode is a disarm; entering one is an arm; away <-> night needs both
      if (b.mode !== 'home' && !d.has(req, 'security.arm')) throw new AuthError('forbidden', 'missing security.arm');
      if (cur !== 'home' && !d.has(req, 'security.disarm')) throw new AuthError('forbidden', 'missing security.disarm');
    }
    try { await svc.setMode(p.homeId, p.name, b.mode, { force: b.force === true, exclude: b.exclude }); }
    catch (e) { if (e instanceof PreflightError) return reply.code(409).send({ error: 'preflight', problems: e.problems, agentDown: e.agentDown }); throw e; }
    return svc.view(p.homeId, p.userId);
  });

  app.put('/api/live/security/config', async (req) => {
    const p = live(req, 'security.configure');
    await svc.setConfig(p.homeId, p.name, configSchema.parse(req.body));
    return svc.view(p.homeId, p.userId);
  });

  app.post('/api/live/security/alarm/stop', async (req) => { const p = live(req, 'security.disarm'); await svc.clearAlarm(p.homeId, p.name); return svc.view(p.homeId, p.userId); });

  app.get('/api/live/security/events', async (req) => {
    const p = live(req, 'security.view');
    const q = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) }).parse(req.query);
    return { items: await svc.events(p.homeId, p.userId, q.limit) };
  });
  app.post('/api/live/security/events/read', async (req) => { const p = live(req, 'security.view'); await svc.markRead(p.homeId, p.userId); return { ok: true }; });
}
