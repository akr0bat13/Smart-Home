import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Permission } from '@smart-home/shared';
import type { Db } from '../db/index.js';
import { HttpError } from '../routes.js';
import { checkLocation, getLocation, saveLocation, validTimezone } from './weather.js';

const body = z.object({
  name: z.string().trim().min(1).max(80),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  timezone: z.string().max(60).refine(validTimezone, 'invalid timezone'),
});

/** "Where is the house": the only coordinates weather is requested for. Seeing needs weather.view, changing needs weather.manage. */
export function registerLocationRoutes(app: FastifyInstance, d: { db: Db; fetch?: typeof fetch; needUser: (req: FastifyRequest, p: Permission) => { homeId: string; mode: string; userId: string } }) {
  const live = (req: FastifyRequest, p: Permission) => { const u = d.needUser(req, p); if (u.mode !== 'live') throw new HttpError(409, 'not_live'); return u; };

  app.get('/api/live/home-location', async (req) => {
    const u = live(req, 'irrigation.weather.view');
    return { location: await getLocation(d.db, u.homeId) };
  });

  // Asks the provider without saving anything.
  app.post('/api/live/home-location/check', async (req) => {
    live(req, 'irrigation.weather.manage');
    return checkLocation(body.parse(req.body), d.fetch);
  });

  app.put('/api/live/home-location', async (req) => {
    const u = live(req, 'irrigation.weather.manage');
    const b = body.parse(req.body);
    const check = await checkLocation(b, d.fetch);
    if (!check.ok) throw new HttpError(422, 'weather_unavailable'); // never save coordinates the provider cannot answer for
    await saveLocation(d.db, u.homeId, { ...b, source: 'manual' }, u.userId);
    return { location: await getLocation(d.db, u.homeId), check };
  });
}
