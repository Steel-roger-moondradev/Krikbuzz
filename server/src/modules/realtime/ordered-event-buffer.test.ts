
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { OrderedEventBuffer } from './ordered-event-buffer.js'

describe('OrderedEventBuffer', () => {
  it('emits events in sequence order', () => {
    const received: number[] = []

    const buffer = new OrderedEventBuffer<{ seq: number }>(
      0,
      (event) => received.push(event.seq),
    )

    buffer.push({ seq: 2 })
    buffer.push({ seq: 1 })

    assert.deepEqual(received, [1, 2])
    assert.equal(buffer.lastSequence, 2)
  })

  it('ignores duplicate and stale events', () => {
    const received: number[] = []

    const buffer = new OrderedEventBuffer<{ seq: number }>(
      0,
      (event) => received.push(event.seq),
    )

    buffer.push({ seq: 1 })
    buffer.push({ seq: 1 })
    buffer.push({ seq: 0 })

    assert.deepEqual(received, [1])
    assert.equal(buffer.lastSequence, 1)
  })

  it('buffers events until missing sequences arrive', () => {
    const received: number[] = []

    const buffer = new OrderedEventBuffer<{ seq: number }>(
      3,
      (event) => received.push(event.seq),
    )

    // Sequence 4 is missing, so sequence 5 must wait.
    buffer.push({ seq: 5 })

    assert.deepEqual(received, [])
    assert.equal(buffer.lastSequence, 3)

    // Receiving sequence 4 releases both 4 and 5.
    buffer.push({ seq: 4 })

    assert.deepEqual(received, [4, 5])
    assert.equal(buffer.lastSequence, 5)
  })

  it('rejects an invalid initial sequence', () => {
    assert.throws(
      () => new OrderedEventBuffer(-1, () => {}),
      /initialSequence must be a non-negative safe integer/,
    )
  })

  it('ignores invalid event sequence numbers', () => {
    const received: number[] = []

    const buffer = new OrderedEventBuffer<{ seq: number }>(
      0,
      (event) => received.push(event.seq),
    )

    buffer.push({ seq: 0 })
    buffer.push({ seq: -1 })
    buffer.push({ seq: Number.NaN })
    buffer.push({ seq: Number.POSITIVE_INFINITY })

    assert.deepEqual(received, [])
    assert.equal(buffer.lastSequence, 0)
  })
})
