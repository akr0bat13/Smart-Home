import { createHash, randomBytes } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';

/** Opaque random token for cookies, invitations and reset links. Only its hash is stored. */
export const newToken = () => randomBytes(32).toString('base64url');
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export const MIN_PASSWORD = 12;
export const passwordProblem = (pw: string) =>
  pw.length < MIN_PASSWORD ? 'too_short' : pw.length > 128 ? 'too_long' : null;

export const hashPassword = (pw: string) => hash(pw); // argon2id, library defaults
export const checkPassword = (stored: string, pw: string) => verify(stored, pw).catch(() => false);

// Verified when the email is unknown so response time does not reveal which accounts exist.
let dummy: Promise<string> | undefined;
export const dummyHash = () => (dummy ??= hashPassword('not-a-real-password-for-timing'));
