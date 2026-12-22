/** Hands messages to whoever iterates it, and waits while there are none. */
export class MessageStream<T> implements AsyncIterable<T> {
  private items: T[] = [];
  private waiter: ((result: IteratorResult<T>) => void) | null = null;
  private ended = false;

  push(message: T): void {
    if (this.ended) return;
    if (this.waiter) {
      this.waiter({ value: message, done: false });
      this.waiter = null;
    } else this.items.push(message);
  }

  /** Lets the reader finish the waiting messages first. */
  end(): void {
    this.ended = true;
    this.waiter?.({ value: undefined, done: true });
    this.waiter = null;
  }

  close(): void {
    this.items = [];
    this.end();
  }

  [Symbol.asyncIterator](): AsyncIterator<T> {
    return {
      next: () => {
        const value = this.items.shift();
        if (value) return Promise.resolve({ value, done: false });
        if (this.ended) return Promise.resolve({ value: undefined, done: true });
        return new Promise((resolve) => {
          this.waiter = resolve;
        });
      },
      return: async () => {
        this.close();
        return { value: undefined, done: true };
      },
    };
  }
}
