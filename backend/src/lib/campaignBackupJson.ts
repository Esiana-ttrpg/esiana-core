const JSON_LEADING_WHITESPACE = new Set([0x09, 0x0a, 0x0d, 0x20]);

/** Whether a prefix begins with a JSON object after ASCII whitespace. */
export function hasJsonObjectPrefix(bytes: Uint8Array): boolean {
  for (const byte of bytes) {
    if (JSON_LEADING_WHITESPACE.has(byte)) continue;
    return byte === 0x7b; // {
  }
  return false;
}
