import assert from 'node:assert/strict'
import test from 'node:test'

import { getSimulatorRetryDelay } from './simulator-retry.js'

test('retry delay doubles after each consecutive failure', () => {
  assert.deepEqual(
    [1, 2, 3, 4].map((attempt) => getSimulatorRetryDelay(attempt)),
    [1_000, 2_000, 4_000, 8_000],
  )
})

test('retry delay is capped', () => {
  assert.equal(getSimulatorRetryDelay(5), 10_000)
  assert.equal(getSimulatorRetryDelay(20), 10_000)
})

test('retry delay supports explicit limits', () => {
  assert.equal(getSimulatorRetryDelay(3, 250, 1_000), 1_000)
})

test('retry delay rejects invalid arguments', () => {
  assert.throws(() => getSimulatorRetryDelay(0))
  assert.throws(() => getSimulatorRetryDelay(1.5))
  assert.throws(() => getSimulatorRetryDelay(1, 0))
  assert.throws(() => getSimulatorRetryDelay(1, 2_000, 1_000))
})
