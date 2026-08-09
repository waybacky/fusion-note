/** Serialize writes per document while allowing independent documents to save concurrently. */
export function createWriteQueue() {
  const running = new Map<string, Promise<void>>();
  return {
    enqueue(key: string, write: () => Promise<void>): Promise<void> {
      const previous = running.get(key) ?? Promise.resolve();
      const next = previous.catch(() => undefined).then(write);
      running.set(key, next);
      void next.finally(() => {
        if (running.get(key) === next) running.delete(key);
      }).catch(() => undefined);
      return next;
    },
    async idle(key?: string): Promise<void> {
      const writes = key ? [running.get(key)].filter(Boolean) : [...running.values()];
      await Promise.all(writes);
    },
  };
}

/** Editors synchronously capture their document before any navigation or destructive action. */
export async function flushEditors(): Promise<void> {
  const detail = { promises: [] as Promise<void>[] };
  window.dispatchEvent(new CustomEvent("fn-flush-editor", { detail }));
  await Promise.all(detail.promises);
}
