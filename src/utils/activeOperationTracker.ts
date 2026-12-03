/** Tracks overlapping async operations without allowing one completion to hide another. */
export function createActiveOperationTracker(onChange: (active: boolean) => void) {
  let count = 0;
  const publish = () => onChange(count > 0);
  return {
    start() {
      count += 1;
      publish();
      let finished = false;
      return () => {
        if (finished) return count;
        finished = true;
        count = Math.max(0, count - 1);
        publish();
        return count;
      };
    },
    get count() { return count; },
  };
}
