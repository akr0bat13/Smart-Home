import cookie from '@fastify/cookie';
import fp from 'fastify-plugin';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AuthError, AuthService, type Principal } from './service.js';

declare module 'fastify' {
  interface FastifyRequest { principal: Principal | null; sessionToken: string | undefined; demoId: string }
}

export const secure = () => process.env.NODE_ENV === 'production';
export const COOKIE = () => (secure() ? '__Host-sh_session' : 'sh_session');
const cookieOpts = (expires?: Date) => ({ httpOnly: true, sameSite: 'lax' as const, secure: secure(), path: '/', expires });

const credentials = z.object({ email: z.string().email().max(200), password: z.string().min(1).max(128) });
const setup = z.object({ setupToken: z.string().min(1).max(200), email: z.string().email().max(200), name: z.string().trim().min(1).max(80), password: z.string().min(1).max(128) });
const passwordChange = z.object({ oldPassword: z.string().min(1).max(128), newPassword: z.string().min(1).max(128) });

export const authStatus: Record<AuthError['code'], number> = {
  invalid_credentials: 401, locked: 429, weak_password: 400, setup_closed: 403, invalid_token: 400, forbidden: 403,
};

export const publicUser = (p: Principal) => ({ id: p.userId, name: p.name, email: p.email, role: p.role, homeId: p.homeId });

export const authPlugin = fp(async function authPlugin(app: FastifyInstance, opts: { auth: AuthService; strict: boolean; allowedOrigins?: string[] }) {
  const { auth } = opts;
  await app.register(cookie);
  app.decorateRequest('principal', null);
  app.decorateRequest('sessionToken', undefined);

  app.addHook('onRequest', async (req: FastifyRequest) => {
    req.sessionToken = req.cookies[COOKIE()];
    req.principal = await auth.authenticate(req.sessionToken);
  });

  // CSRF: SameSite=Lax plus a same-origin check on every state-changing request.
  app.addHook('preHandler', async (req, reply) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || !req.sessionToken) return;
    const origin = req.headers.origin;
    const ok = origin && (new URL(origin).host === req.headers.host || opts.allowedOrigins?.includes(origin));
    if (!ok) return reply.code(403).send({ error: 'bad_origin' });
  });

  app.get('/api/auth/session', async (req) => ({ authenticated: !!req.principal, user: req.principal ? publicUser(req.principal) : null }));

  app.post('/api/auth/setup', { config: { rateLimit: { max: opts.strict ? 5 : 1e6, timeWindow: '1 minute' } } }, async (req, reply) => {
    await auth.setupOwner(setup.parse(req.body));
    return reply.code(201).send({ ok: true });
  });

  app.post('/api/auth/login', { config: { rateLimit: { max: opts.strict ? 10 : 1e6, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { email, password } = credentials.parse(req.body);
    const s = await auth.login(email, password, req.headers['user-agent']);
    reply.setCookie(COOKIE(), s.token, cookieOpts(s.expiresAt));
    req.principal = await auth.authenticate(s.token); // lets the audit log attribute the sign-in
    return { ok: true };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    if (req.sessionToken) await auth.logout(req.sessionToken);
    reply.clearCookie(COOKIE(), cookieOpts());
    return { ok: true };
  });

  const needUser = (req: FastifyRequest) => {
    if (!req.principal) throw new AuthError('invalid_credentials');
    return req.principal;
  };

  app.get('/api/auth/sessions', async (req) => {
    const p = needUser(req);
    return (await auth.listSessions(p.userId)).map((s) => ({ ...s, current: s.id === p.sessionId }));
  });
  app.delete('/api/auth/sessions/:id', async (req) => {
    await auth.revokeSession(needUser(req).userId, z.object({ id: z.string().uuid() }).parse(req.params).id);
    return { ok: true };
  });
  app.post('/api/auth/password', async (req) => {
    const p = needUser(req);
    const { oldPassword, newPassword } = passwordChange.parse(req.body);
    await auth.changePassword(p.userId, p.sessionId, oldPassword, newPassword);
    return { ok: true };
  });
});
