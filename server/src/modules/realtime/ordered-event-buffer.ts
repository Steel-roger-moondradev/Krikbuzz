export interface SequencedEvent {
  seq: number
}

export class OrderedEventBuffer<T extends SequencedEvent> {
  private cursor: number
  private readonly pending = new Map<number, T>()

  constructor(
    initialSequence: number,
    private readonly onEvent: (event: T) => void,
  ) {
    if (!Number.isSafeInteger(initialSequence) || initialSequence < 0) {
      throw new Error('initialSequence must be a non-negative safe integer')
    }
    this.cursor = initialSequence
  }

  get lastSequence(): number {
    return this.cursor
  }

  push(event: T): void {
    if (!Number.isSafeInteger(event.seq) || event.seq <= this.cursor) return
    this.pending.set(event.seq, event)

    while (this.pending.has(this.cursor + 1)) {
      const next = this.pending.get(this.cursor + 1)!
      this.pending.delete(next.seq)
      this.cursor = next.seq
      this.onEvent(next)
    }
  }
}
