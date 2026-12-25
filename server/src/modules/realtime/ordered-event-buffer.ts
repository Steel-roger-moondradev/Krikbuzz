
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
    if (
      !Number.isSafeInteger(initialSequence) ||
      initialSequence < 0
    ) {
      throw new Error(
        'initialSequence must be a non-negative safe integer',
      )
    }

    this.cursor = initialSequence
  }

  /**
   * Last contiguous sequence emitted to the consumer.
   */
  get lastSequence(): number {
    return this.cursor
  }

  /**
   * Number of events waiting for an earlier sequence.
   */
  get pendingCount(): number {
    return this.pending.size
  }

  /**
   * True when at least one event is waiting for a missing sequence.
   */
  get hasGap(): boolean {
    return this.pending.size > 0
  }

  /**
   * The next sequence required to continue contiguous delivery.
   */
  get expectedSequence(): number {
    return this.cursor + 1
  }

  push(event: T): void {
    if (!Number.isSafeInteger(event.seq) || event.seq <= this.cursor) {
      return
    }

    // Keep the first event for a sequence; ignore duplicate publications.
    if (!this.pending.has(event.seq)) {
      this.pending.set(event.seq, event)
    }

    // Emit only contiguous events.
    while (this.pending.has(this.cursor + 1)) {
      const nextSequence = this.cursor + 1
      const next = this.pending.get(nextSequence)!

      this.pending.delete(nextSequence)
      this.cursor = nextSequence

      this.onEvent(next)
    }
  }
}
