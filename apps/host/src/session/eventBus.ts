type EventHandler<T> = (event: T) => void;

export class EventBus<TEvent extends { type: string }> {
  private readonly handlers = new Map<string, Set<EventHandler<TEvent>>>();

  on(type: TEvent["type"], handler: EventHandler<TEvent>): () => void {
    const existing = this.handlers.get(type) ?? new Set<EventHandler<TEvent>>();
    existing.add(handler);
    this.handlers.set(type, existing);

    return () => {
      const set = this.handlers.get(type);
      if (!set) return;
      set.delete(handler);
      if (set.size === 0) {
        this.handlers.delete(type);
      }
    };
  }

  emit(event: TEvent): void {
    const set = this.handlers.get(event.type);
    if (!set) return;

    for (const handler of set) {
      handler(event);
    }
  }

  clear(): void {
    this.handlers.clear();
  }
}
