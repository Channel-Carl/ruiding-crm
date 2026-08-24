import { pbkdf2Sync, randomBytes } from 'node:crypto';

export const LOCAL_SEED_PASSWORD = 'LocalDevPassw0rd!';
export const PASSWORD_ITERATIONS = 100_000;
export const PASSWORD_KEYLEN = 32;

export function hashPassword(password: string): {
  algorithm: 'pbkdf2-sha256';
  iterations: number;
  salt: string;
  hash: string;
} {
  const salt = randomBytes(16);
  const derived = pbkdf2Sync(password, salt, PASSWORD_ITERATIONS, PASSWORD_KEYLEN, 'sha256');
  return {
    algorithm: 'pbkdf2-sha256',
    iterations: PASSWORD_ITERATIONS,
    salt: salt.toString('base64url'),
    hash: derived.toString('base64url'),
  };
}
