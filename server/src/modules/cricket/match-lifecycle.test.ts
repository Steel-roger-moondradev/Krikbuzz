import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import {
  getDeliveryLifecycle,
  MAX_LEGAL_BALLS,
} from './match-lifecycle.js'

describe('Two-innings match lifecycle', () => {
  it('continues the first innings before 10 wickets or 20 overs', () => {
    assert.equal(
      getDeliveryLifecycle(1, { runs: 120, wickets: 4, legalBalls: 119 }, null),
      'CONTINUE',
    )
  })

  it('starts the second innings when the first innings reaches 20 overs', () => {
    assert.equal(
      getDeliveryLifecycle(
        1,
        { runs: 185, wickets: 7, legalBalls: MAX_LEGAL_BALLS },
        null,
      ),
      'START_SECOND_INNINGS',
    )
  })

  it('starts the second innings when the first innings loses 10 wickets', () => {
    assert.equal(
      getDeliveryLifecycle(1, { runs: 142, wickets: 10, legalBalls: 91 }, null),
      'START_SECOND_INNINGS',
    )
  })

  it('continues the chase while the target and innings limits are not reached', () => {
    assert.equal(
      getDeliveryLifecycle(2, { runs: 100, wickets: 3, legalBalls: 80 }, 186),
      'CONTINUE',
    )
  })

  it('completes the match immediately when the target is reached', () => {
    assert.equal(
      getDeliveryLifecycle(2, { runs: 186, wickets: 5, legalBalls: 100 }, 186),
      'MATCH_COMPLETED',
    )
  })

  it('completes the match when the chasing side loses 10 wickets', () => {
    assert.equal(
      getDeliveryLifecycle(2, { runs: 150, wickets: 10, legalBalls: 90 }, 186),
      'MATCH_COMPLETED',
    )
  })

  it('completes the match when the chasing side uses all 20 overs', () => {
    assert.equal(
      getDeliveryLifecycle(
        2,
        { runs: 170, wickets: 8, legalBalls: MAX_LEGAL_BALLS },
        186,
      ),
      'MATCH_COMPLETED',
    )
  })

  it('rejects an invalid innings number', () => {
    assert.throws(
      () => getDeliveryLifecycle(3, { runs: 0, wickets: 0, legalBalls: 0 }, null),
      /Only innings 1 and 2/,
    )
  })

  it('rejects a missing second-innings target', () => {
    assert.throws(
      () => getDeliveryLifecycle(2, { runs: 0, wickets: 0, legalBalls: 0 }, null),
      /valid target/,
    )
  })
})
