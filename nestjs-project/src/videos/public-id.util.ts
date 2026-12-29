import { randomBytes } from 'node:crypto';

const ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
export const PUBLIC_ID_LENGTH = 12;

/**
 * Short, non-sequential public identifier for a video URL.
 * Uniqueness is enforced by the database constraint; callers retry on
 * collision (same pattern as channel nicknames in Phase 02).
 */
export function generatePublicId(length = PUBLIC_ID_LENGTH): string {
  const bytes = randomBytes(length);
  let id = '';
  for (let i = 0; i < length; i++) {
    id += ALPHABET[bytes[i] % ALPHABET.length];
  }
  return id;
}
