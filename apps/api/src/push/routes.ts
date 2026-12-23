import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { CATEGORIES, type PushCategory } from './rules.js';
import type { PushService } from './service.js';

const reg = z.object({ token: z.string().min(20).max(4096), platform: z.literal('android').default('android') }).strict();
const cats = Object.keys(CATEGORIES) as [PushCategory, ...PushCategory[]];
const prefs = z.object({ categories: z.object(Object.fromEntries(cats.map((c) => [c, z.boolean().optional()]))).strict(), hideOnLock: z.boolean() }).strict();

/** The token is tied to the signed-in user and the session it came from. Allowed in live mode through the /api/me prefix. */
export function registerPushRoutes(app: FastifyInstance, push: PushService) {
  const user = (req: FastifyRequest) => { if (!req.principal) throw Object.assign(new Error('unauthenticated'), { statusCode: 401 }); return req.principal; };
  app.get('/api/me/push', async (req) => push.prefs(user(req).userId));
  app.put('/api/me/push', async (req) => { const p = user(req); await push.setPrefs(p.userId, prefs.parse(req.body)); return push.prefs(p.userId); });
  app.post('/api/me/push/register', async (req) => { const p = user(req); const b = reg.parse(req.body); await push.register(p.userId, p.sessionId, b.token, b.platform); return { ok: true }; });
  app.post('/api/me/push/unregister', async (req) => { const p = user(req); await push.unregister(p.userId, reg.parse(req.body).token); return { ok: true }; });
}
