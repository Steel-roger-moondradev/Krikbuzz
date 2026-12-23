
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { applyDelivery } from './scoring.engine.js'
import type { DeliveryInput, InningsScore } from './scoring.types.js'

const initialScore: InningsScore = {
  runs: 0,
  wickets: 0,
  legalBalls: 0,
}

describe('Cricket scoring engine', () => {
  it('scores a normal delivery', () => {
    const result = applyDelivery(initialScore, {
      batterRuns: 4,
      extraRuns: 0,
      extraType: 'NONE',
      isWicket: false,
    })

    assert.equal(result.totalRuns, 4)
    assert.deepEqual(result.score, {
      runs: 4,
      wickets: 0,
      legalBalls: 1,
    })
  })

  it('does not increment legal balls for a wide', () => {
    const result = applyDelivery(initialScore, {
      batterRuns: 0,
      extraRuns: 1,
      extraType: 'WIDE',
      isWicket: false,
    })

    assert.equal(result.isLegalDelivery, false)
    assert.equal(result.score.legalBalls, 0)
    assert.equal(result.score.runs, 1)
  })

  it('counts batter runs and extras on a no-ball', () => {
    const result = applyDelivery(initialScore, {
      batterRuns: 4,
      extraRuns: 1,
      extraType: 'NO_BALL',
      isWicket: false,
    })

    assert.equal(result.totalRuns, 5)
    assert.equal(result.score.runs, 5)
    assert.equal(result.score.legalBalls, 0)
  })

  it('counts byes as legal deliveries', () => {
    const result = applyDelivery(initialScore, {
      batterRuns: 0,
      extraRuns: 3,
      extraType: 'BYE',
      isWicket: false,
    })

    assert.equal(result.totalRuns, 3)
    assert.equal(result.isLegalDelivery, true)
    assert.equal(result.score.legalBalls, 1)
  })

  it('counts leg-byes as legal deliveries', () => {
    const result = applyDelivery(initialScore, {
      batterRuns: 0,
      extraRuns: 2,
      extraType: 'LEG_BYE',
      isWicket: false,
    })

    assert.equal(result.score.runs, 2)
    assert.equal(result.score.legalBalls, 1)
  })

  it('increments wickets correctly', () => {
    const result = applyDelivery(initialScore, {
      batterRuns: 0,
      extraRuns: 0,
      extraType: 'NONE',
      isWicket: true,
      wicketType: 'BOWLED',
      dismissedBatter: 'Batter A',
    })

    assert.equal(result.score.wickets, 1)
    assert.equal(result.isWicket, true)
  })

  it('does not complete an over on an illegal delivery', () => {
    const result = applyDelivery(
      { runs: 10, wickets: 0, legalBalls: 5 },
      {
        batterRuns: 0,
        extraRuns: 1,
        extraType: 'WIDE',
        isWicket: false,
      },
    )

    assert.equal(result.overNumber, 1)
    assert.equal(result.ballInOver, 6)
    assert.equal(result.score.legalBalls, 5)
  })

  it('moves to the next over after six legal deliveries', () => {
    const result = applyDelivery(
      { runs: 10, wickets: 0, legalBalls: 6 },
      {
        batterRuns: 1,
        extraRuns: 0,
        extraType: 'NONE',
        isWicket: false,
      },
    )

    assert.equal(result.overNumber, 2)
    assert.equal(result.ballInOver, 1)
    assert.equal(result.score.legalBalls, 7)
  })

  it('rejects a wide without its mandatory extra run', () => {
    const input: DeliveryInput = {
      batterRuns: 0,
      extraRuns: 0,
      extraType: 'WIDE',
      isWicket: false,
    }

    assert.throws(
      () => applyDelivery(initialScore, input),
      /at least one extra run/,
    )
  })

  it('rejects deliveries after ten wickets', () => {
    assert.throws(
      () =>
        applyDelivery(
          { runs: 100, wickets: 10, legalBalls: 60 },
          {
            batterRuns: 1,
            extraRuns: 0,
            extraType: 'NONE',
            isWicket: false,
          },
        ),
      /Innings is already complete/,
    )
  })
})
