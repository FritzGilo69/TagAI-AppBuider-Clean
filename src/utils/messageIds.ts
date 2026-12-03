let fallbackSequence = 0;

/** Create collision-resistant IDs for concurrently-created chat messages. */
export function createMessageId(prefix: string): string {
  const cryptoApi = globalThis.crypto;
  if (typeof cryptoApi?.randomUUID === 'function') {
    return `${prefix}-${cryptoApi.randomUUID()}`;
  }

  // Older/insecure browser contexts may not expose randomUUID. A module-level
  // sequence prevents same-millisecond collisions within this app instance.
  fallbackSequence = (fallbackSequence + 1) % Number.MAX_SAFE_INTEGER;
  return `${prefix}-${Date.now().toString(36)}-${fallbackSequence.toString(36)}`;
}
