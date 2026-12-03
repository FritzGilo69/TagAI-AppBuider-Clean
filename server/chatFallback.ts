/** A partially streamed answer cannot be transparently replaced by another model. */
export function shouldTryNextChatModel(streamHasStarted: boolean): boolean {
  return !streamHasStarted;
}
