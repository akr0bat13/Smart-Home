import { randomUUID } from 'node:crypto';
import {
  ROLE_RANK, canSeeDevice, effectivePermissions, isPermission, type AccessProfile, type Device, type Permission,
} from '@smart-home/shared';
import type { Db } from '../db/index.js';
import { hashPassword, hashToken, newToken, passwordProblem } from './crypto.js';
import { AuthError, AuthService, type Principal, type Role } from './service.js';

type R = Record<string, unknown>;
const INVITE_DAYS = 7;
const RESET_MINUTES = 60;

export interface MemberInput {
  role: Exclude<Role, 'owner'>;
  grants: string[]; denies: string[]; roomIds: string[] | null; deviceAllow: string[]; deviceDeny: string[];
  accessExpiresAt: string | null;
}

export interface Member {
  id: string; name: string; email: string; role: Role; status: 'active' | 'blocked';
  lastLoginAt: Date | null; roomIds: string[] | null; grants: string[]; denies: string[];
  deviceAllow: string[]; deviceDeny: string[]; accessExpiresAt: Date | null;
}

const forbidden = (msg: string) => new AuthError('forbidden', msg);

/** Account management. Every method re-checks the actor's own rights: no escalation, no touching peers. */
export class MemberService {
  /** `devices` is the server's own list of the actor's devices; without it device ids cannot be checked and any change to them is refused. */
  constructor(private db: Db, private auth: AuthService, private clock: () => Date = () => new Date(), private devices: (actor: Principal) => Promise<Device[]> = async () => []) {}

  private require(actor: Principal, permission: Permission) {
    if (!effectivePermissions(actor).has(permission)) throw forbidden(`missing ${permission}`);
  }

  /** The actor may only hand out rights they hold themselves, and only to users ranked below them. */
  private assertCanSet(actor: Principal, target: MemberInput) {
    if (ROLE_RANK[target.role] >= ROLE_RANK[actor.role]) throw forbidden('role is not below yours');
    const mine = effectivePermissions(actor);
    const bad = [...target.grants, ...target.denies].find((p) => !isPermission(p));
    if (bad) throw forbidden('unknown permission');
    if (target.grants.some((p) => !mine.has(p as Permission))) throw forbidden('cannot grant what you do not have');
    if (target.role === 'guest' && (!target.roomIds || target.roomIds.length === 0)) throw forbidden('guest needs at least one room');
  }

  /**
   * Device ids are references, not free text: a new id must exist in the server's device list, lists must not repeat or contradict themselves,
   * and an allowed device must be one the actor can see. Ids already stored are left alone (never auto-cleaned, so nothing widens silently).
   */
  private async assertDeviceRefs(actor: Principal, target: MemberInput, current?: { allow: string[]; deny: string[] }) {
    const { deviceAllow: allow, deviceDeny: deny } = target;
    if (new Set(allow).size !== allow.length || new Set(deny).size !== deny.length || allow.some((id) => deny.includes(id))) throw forbidden('device lists repeat or conflict');
    const added = [...allow.filter((id) => !current?.allow.includes(id)).map((id) => [id, true] as const), ...deny.filter((id) => !current?.deny.includes(id)).map((id) => [id, false] as const)];
    if (added.length === 0) return;
    const known = new Map((await this.devices(actor)).map((d) => [d.id, d]));
    for (const [id, needsView] of added) {
      const d = known.get(id);
      if (!d) throw forbidden('unknown device');
      if (needsView && !canSeeDevice(actor, d)) throw forbidden('device is outside your access');
    }
  }

  async list(actor: Principal): Promise<Member[]> {
    this.require(actor, 'users.view');
    const rows = await this.db.query<R>(
      `select u.id, u.name, u.email, u.status, u.last_login_at, m.role, m.grants, m.denies, m.room_ids, m.device_allow, m.device_deny, m.expires_at
         from users u join memberships m on m.user_id = u.id where m.home_id = $1 order by u.created_at`, [actor.homeId]);
    return rows.map((r) => ({
      id: r.id as string, name: r.name as string, email: r.email as string, role: r.role as Role, status: r.status as 'active' | 'blocked',
      lastLoginAt: r.last_login_at as Date | null, roomIds: r.room_ids as string[] | null, grants: r.grants as string[], denies: r.denies as string[],
      deviceAllow: r.device_allow as string[], deviceDeny: r.device_deny as string[], accessExpiresAt: r.expires_at as Date | null,
    }));
  }

  async invite(actor: Principal, input: MemberInput & { email: string; name: string }) {
    this.require(actor, 'users.manage');
    this.assertCanSet(actor, input);
    await this.assertDeviceRefs(actor, input);
    const email = input.email.trim().toLowerCase();
    const [exists] = await this.db.query('select 1 from users where lower(email) = $1', [email]);
    if (exists) throw new AuthError('forbidden', 'already_member');
    const token = newToken();
    const now = this.clock();
    await this.db.query(
      `insert into invitations (id, home_id, email, name, role, grants, denies, room_ids, device_allow, device_deny, access_expires_at, token_hash, invited_by, expires_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [randomUUID(), actor.homeId, email, input.name.trim(), input.role, input.grants, input.denies, input.roomIds, input.deviceAllow, input.deviceDeny,
        input.accessExpiresAt, hashToken(token), actor.userId, new Date(now.getTime() + INVITE_DAYS * 86400_000)]);
    return { token, expiresInDays: INVITE_DAYS }; // shown once to the inviter
  }

  async listInvitations(actor: Principal) {
    this.require(actor, 'users.manage');
    return (await this.db.query<R>(
      'select id, email, name, role, expires_at, accepted_at, revoked_at from invitations where home_id = $1 order by created_at desc', [actor.homeId],
    )).map((r) => ({ id: r.id as string, email: r.email as string, name: r.name as string, role: r.role as Role, expiresAt: r.expires_at as Date,
      status: r.accepted_at ? 'accepted' : r.revoked_at ? 'revoked' : (r.expires_at as Date) <= this.clock() ? 'expired' : 'pending' }));
  }

  async revokeInvitation(actor: Principal, id: string) {
    this.require(actor, 'users.manage');
    await this.db.query('update invitations set revoked_at = $3 where id = $1 and home_id = $2 and accepted_at is null', [id, actor.homeId, this.clock()]);
  }

  async acceptInvitation(token: string, password: string) {
    if (passwordProblem(password)) throw new AuthError('weak_password');
    const now = this.clock();
    const [inv] = await this.db.query<R>(
      'select * from invitations where token_hash = $1 and accepted_at is null and revoked_at is null and expires_at > $2', [hashToken(token), now]);
    if (!inv) throw new AuthError('invalid_token');
    const userId = randomUUID();
    await this.db.query("insert into users (id, email, name, password_hash, status) values ($1,$2,$3,$4,'active')",
      [userId, inv.email, inv.name, await hashPassword(password)]);
    await this.db.query(
      'insert into memberships (user_id, home_id, role, grants, denies, room_ids, device_allow, device_deny, expires_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [userId, inv.home_id, inv.role, inv.grants, inv.denies, inv.room_ids, inv.device_allow, inv.device_deny, inv.access_expires_at]);
    await this.db.query('update invitations set accepted_at = $2 where id = $1', [inv.id, now]);
    return userId;
  }

  /** Loads a target in the actor's home and checks the actor outranks them. Nobody can edit themselves here. */
  private async target(actor: Principal, userId: string) {
    this.require(actor, 'users.manage');
    if (userId === actor.userId) throw forbidden('cannot change yourself');
    const [t] = await this.db.query<R>(
      'select m.role, m.grants, m.denies, m.room_ids, m.device_allow, m.device_deny, m.expires_at from memberships m where m.user_id = $1 and m.home_id = $2', [userId, actor.homeId]);
    if (!t) throw new AuthError('invalid_token', 'not_found');
    if (ROLE_RANK[t.role as Role] >= ROLE_RANK[actor.role]) throw forbidden('target is not below you');
    return t;
  }

  async update(actor: Principal, userId: string, patch: Partial<MemberInput>) {
    const t = await this.target(actor, userId);
    const next: MemberInput = {
      role: (patch.role ?? t.role) as MemberInput['role'],
      grants: patch.grants ?? (t.grants as string[]), denies: patch.denies ?? (t.denies as string[]),
      roomIds: patch.roomIds !== undefined ? patch.roomIds : (t.room_ids as string[] | null),
      deviceAllow: patch.deviceAllow ?? (t.device_allow as string[]), deviceDeny: patch.deviceDeny ?? (t.device_deny as string[]),
      accessExpiresAt: patch.accessExpiresAt !== undefined ? patch.accessExpiresAt : t.expires_at ? (t.expires_at as Date).toISOString() : null,
    };
    this.assertCanSet(actor, next);
    await this.assertDeviceRefs(actor, next, { allow: t.device_allow as string[], deny: t.device_deny as string[] });
    await this.db.query(
      'update memberships set role=$3, grants=$4, denies=$5, room_ids=$6, device_allow=$7, device_deny=$8, expires_at=$9 where user_id=$1 and home_id=$2',
      [userId, actor.homeId, next.role, next.grants, next.denies, next.roomIds, next.deviceAllow, next.deviceDeny, next.accessExpiresAt]);
  }

  async setBlocked(actor: Principal, userId: string, blocked: boolean) {
    await this.target(actor, userId);
    await this.db.query('update users set status = $2 where id = $1', [userId, blocked ? 'blocked' : 'active']);
    if (blocked) await this.auth.revokeAllSessions(userId);
  }

  async revokeAccess(actor: Principal, userId: string) {
    await this.target(actor, userId);
    await this.db.query('delete from memberships where user_id = $1 and home_id = $2', [userId, actor.homeId]);
    await this.auth.revokeAllSessions(userId);
  }

  /** Recovery without email: a manager issues a one-time link, shown once. */
  async createResetLink(actor: Principal, userId: string) {
    await this.target(actor, userId);
    const token = newToken();
    await this.db.query('insert into password_resets (token_hash, user_id, expires_at) values ($1,$2,$3)',
      [hashToken(token), userId, new Date(this.clock().getTime() + RESET_MINUTES * 60_000)]);
    return { token, expiresInMinutes: RESET_MINUTES };
  }

  async resetPassword(token: string, password: string) {
    if (passwordProblem(password)) throw new AuthError('weak_password');
    const now = this.clock();
    const [r] = await this.db.query<R>('select user_id from password_resets where token_hash = $1 and used_at is null and expires_at > $2', [hashToken(token), now]);
    if (!r) throw new AuthError('invalid_token');
    await this.db.query('update password_resets set used_at = $2 where token_hash = $1', [hashToken(token), now]);
    await this.db.query('update users set password_hash = $2, failed_logins = 0, locked_until = null where id = $1', [r.user_id, await hashPassword(password)]);
    await this.auth.revokeAllSessions(r.user_id as string);
  }

  /** Sessions of another user, for the "Active sessions" admin view. */
  async sessionsOf(actor: Principal, userId: string) {
    await this.target(actor, userId);
    return this.auth.listSessions(userId);
  }
}

export type { AccessProfile };
