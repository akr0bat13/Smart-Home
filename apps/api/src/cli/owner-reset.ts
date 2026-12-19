// Break-glass recovery for a lost Owner password. Runs only inside the Railway container
// (`railway ssh` -> `node apps/api/dist/owner-reset.js owner@example.com`), so it needs Railway account access.
// Prints a one-time reset link (valid 60 min). No public endpoint exists for this.
import { newToken, hashToken } from '../auth/crypto.js';
import { openDb } from '../db/index.js';

const email = process.argv[2]?.trim().toLowerCase();
if (!email) { console.error('usage: owner-reset <owner-email>'); process.exit(2); }

const db = await openDb();
const [owner] = await db.query<{ id: string }>(
  `select u.id from users u join memberships m on m.user_id = u.id
   where lower(u.email) = $1 and m.role = 'owner' and u.status = 'active'`, [email]);
if (!owner) { console.error('No active owner with that email.'); await db.close(); process.exit(1); }

const token = newToken();
await db.query('insert into password_resets (token_hash, user_id, expires_at) values ($1,$2,$3)',
  [hashToken(token), owner.id, new Date(Date.now() + 60 * 60_000)]);
await db.query('update users set failed_logins = 0, locked_until = null where id = $1', [owner.id]);
console.log(`Open <APP_URL>/reset?token=${token}  (valid 60 minutes, single use)`);
await db.close();
