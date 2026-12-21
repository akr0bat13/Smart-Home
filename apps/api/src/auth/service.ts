import { randomUUID, timingSafeEqual } from 'node:crypto';
import type { Db } from '../db/index.js';
import { checkPassword, dummyHash, hashPassword, hashToken, newToken, passwordProblem } from './crypto.js';

export type Role = 'owner' | 'admin' | 'family' | 'guest' | 'viewer';

/** Who is making a request, resolved from the session on every call. */
export interface Principal {
  userId: string;
  homeId: string;
  sessionId: string;
  email: string;
  name: string;
  role: Role;
  grants: string[];
  denies: string[];
  /** null = all rooms */
  roomIds: string[] | null;
  deviceAllow: string[];
  deviceDeny: string[];
  mode: 'demo' | 'live';
}

export class AuthError extends Error {
  constructor(public code: 'invalid_credentials' | 'locked' | 'weak_password' | 'setup_closed' | 'invalid_token' | 'forbidden', message: string = code) {
    super(message);
  }
}

const SESSION_DAYS = 14;
const MAX_FAILED = 10;
const LOCK_MINUTES = 15;
const addMs = (d: Date, ms: number) => new Date(d.getTime() + ms);

type R = Record<string, unknown>;

export class AuthService {
  constructor(private db: Db, private clock: () => Date = () => new Date()) {}

  /** First-run: creates the home and its Owner. Needs the one-time BOOTSTRAP_TOKEN from Railway Variables. */
  async setupOwner(input: { setupToken: string; email: string; name: string; password: string }, bootstrapToken = process.env.BOOTSTRAP_TOKEN) {
    const n = (await this.db.query<{ n: number }>('select count(*)::int as n from users'))[0]?.n ?? 0;
    const a = Buffer.from(input.setupToken), b = Buffer.from(bootstrapToken ?? '');
    if (!bootstrapToken || Number(n) > 0 || a.length !== b.length || !timingSafeEqual(a, b)) throw new AuthError('setup_closed');
    if (passwordProblem(input.password)) throw new AuthError('weak_password');
    const homeId = randomUUID(), userId = randomUUID();
    await this.db.query('insert into homes (id, name) values ($1, $2)', [homeId, 'Мой дом']);
    await this.db.query(
      "insert into users (id, email, name, password_hash, status) values ($1, $2, $3, $4, 'active')",
      [userId, input.email.trim().toLowerCase(), input.name.trim(), await hashPassword(input.password)],
    );
    await this.db.query("insert into memberships (user_id, home_id, role) values ($1, $2, 'owner')", [userId, homeId]);
    return { userId, homeId };
  }

  async login(email: string, password: string, userAgent?: string) {
    const now = this.clock();
    const [user] = await this.db.query<R>('select * from users where lower(email) = $1', [email.trim().toLowerCase()]);
    // Same work whether or not the account exists, so timing does not leak it.
    const ok = await checkPassword((user?.password_hash as string | null) ?? (await dummyHash()), password);
    if (!user || user.status !== 'active') throw new AuthError('invalid_credentials');
    if (user.locked_until && (user.locked_until as Date) > now) throw new AuthError('locked');
    if (!ok) {
      const failed = Number(user.failed_logins) + 1;
      await this.db.query('update users set failed_logins = $2, locked_until = $3 where id = $1',
        [user.id, failed >= MAX_FAILED ? 0 : failed, failed >= MAX_FAILED ? addMs(now, LOCK_MINUTES * 60_000) : null]);
      throw new AuthError('invalid_credentials');
    }
    const [m] = await this.db.query<R>('select expires_at from memberships where user_id = $1', [user.id]);
    if (!m || (m.expires_at && (m.expires_at as Date) <= now)) throw new AuthError('invalid_credentials');
    await this.db.query('update users set failed_logins = 0, locked_until = null, last_login_at = $2 where id = $1', [user.id, now]);
    return this.createSession(user.id as string, userAgent);
  }

  async createSession(userId: string, userAgent?: string) {
    const now = this.clock();
    const token = newToken();
    const id = randomUUID();
    await this.db.query(
      'insert into sessions (id, user_id, token_hash, user_agent, created_at, last_seen_at, expires_at) values ($1,$2,$3,$4,$5,$5,$6)',
      [id, userId, hashToken(token), userAgent?.slice(0, 200) ?? null, now, addMs(now, SESSION_DAYS * 86400_000)],
    );
    return { token, sessionId: id, expiresAt: addMs(now, SESSION_DAYS * 86400_000) };
  }

  /** Resolves a cookie token to a Principal; permissions are read fresh so changes apply immediately. */
  async authenticate(token: string | undefined): Promise<Principal | null> {
    if (!token) return null;
    const now = this.clock();
    const [r] = await this.db.query<R>(
      `select s.id as session_id, s.mode, u.id as user_id, u.email, u.name, u.status,
              m.home_id, m.role, m.grants, m.denies, m.room_ids, m.device_allow, m.device_deny, m.expires_at as access_expires_at
         from sessions s
         join users u on u.id = s.user_id
         join memberships m on m.user_id = u.id
        where s.token_hash = $1 and s.revoked_at is null and s.expires_at > $2`,
      [hashToken(token), now],
    );
    if (!r || r.status !== 'active' || (r.access_expires_at && (r.access_expires_at as Date) <= now)) return null;
    await this.db.query('update sessions set last_seen_at = $2 where id = $1 and last_seen_at < $3', [r.session_id, now, addMs(now, -60_000)]);
    return {
      userId: r.user_id as string, homeId: r.home_id as string, sessionId: r.session_id as string,
      email: r.email as string, name: r.name as string, role: r.role as Role,
      grants: r.grants as string[], denies: r.denies as string[], roomIds: r.room_ids as string[] | null,
      deviceAllow: r.device_allow as string[], deviceDeny: r.device_deny as string[], mode: r.mode as 'demo' | 'live',
    };
  }

  async logout(token: string) {
    await this.db.query('update sessions set revoked_at = $2 where token_hash = $1 and revoked_at is null', [hashToken(token), this.clock()]);
  }

  async listSessions(userId: string) {
    return (await this.db.query<R>(
      'select id, user_agent, created_at, last_seen_at from sessions where user_id = $1 and revoked_at is null and expires_at > $2 order by last_seen_at desc',
      [userId, this.clock()],
    )).map((s) => ({ id: s.id as string, userAgent: s.user_agent as string | null, createdAt: s.created_at as Date, lastSeenAt: s.last_seen_at as Date }));
  }

  /** Revokes one session; a user can only touch their own (managers go through MemberService). */
  async revokeSession(userId: string, sessionId: string) {
    await this.db.query('update sessions set revoked_at = $3 where id = $1 and user_id = $2 and revoked_at is null', [sessionId, userId, this.clock()]);
  }

  async revokeAllSessions(userId: string, exceptSessionId?: string) {
    await this.db.query(
      'update sessions set revoked_at = $2 where user_id = $1 and revoked_at is null and ($3::uuid is null or id <> $3::uuid)',
      [userId, this.clock(), exceptSessionId ?? null],
    );
  }

  /** Changing the password ends every other session. */
  async changePassword(userId: string, sessionId: string, oldPassword: string, newPassword: string) {
    if (passwordProblem(newPassword)) throw new AuthError('weak_password');
    const [u] = await this.db.query<R>('select password_hash from users where id = $1', [userId]);
    if (!u || !(await checkPassword(u.password_hash as string, oldPassword))) throw new AuthError('invalid_credentials');
    await this.db.query('update users set password_hash = $2 where id = $1', [userId, await hashPassword(newPassword)]);
    await this.revokeAllSessions(userId, sessionId);
  }
}
