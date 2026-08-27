const PASSWORD_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$';

/** Rejection sampling so each charset index is unbiased (avoids `byte % 58` skew). */
export function generateTemporaryPassword(length = 16): string {
  const size = Math.max(12, length);
  const charsetSize = PASSWORD_CHARS.length;
  const limit = 256 - (256 % charsetSize);
  let result = '';
  while (result.length < size) {
    const bytes = crypto.getRandomValues(new Uint8Array(size - result.length));
    for (const byte of bytes) {
      if (byte < limit) {
        result += PASSWORD_CHARS[byte % charsetSize];
        if (result.length === size) break;
      }
    }
  }
  return result;
}

export function generateDefaultUsername(): string {
  const [suffix] = crypto.getRandomValues(new Uint32Array(1));
  return `user_${(suffix ?? 0).toString(36)}`;
}
