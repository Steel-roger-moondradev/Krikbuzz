
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import {
  advanceBattingState,
  generateDelivery,
} from './simulator.engine.js'

import type {
  BattingState,
  GeneratedDelivery,
} from './simulator.engine.js'

const initialState: BattingState = {
  striker: 'Batter A',
  nonStriker: 'Batter B',
  nextBatterIndex: 2,
  battingLineup: [
    'Batter A',
    'Batter B',
    'Batter C',
    'Batter D',
    'Batter E',
  ],
}

describe('Simulator delivery generation', () => {
  it('generates a dot ball', () => {
    const result = generateDelivery('Batter A', () => 0.01)

    assert.equal(result.input.batterRuns, 0)
    assert.equal(result.input.extraType, 'NONE')
    assert.equal(result.input.isWicket, false)
  })

  it('generates a four', () => {
    const result = generateDelivery('Batter A', () => 0.80)

    assert.equal(result.input.batterRuns, 4)
    assert.equal(result.completedRuns, 4)
  })

  it('generates a wide', () => {
    const result = generateDelivery('Batter A', () => 0.92)

    assert.equal(result.input.extraType, 'WIDE')
    assert.equal(result.input.extraRuns, 1)
  })

  it('generates a wicket with the actual striker name', () => {
    const result = generateDelivery('Batter A', () => 0.99)

    assert.equal(result.input.isWicket, true)
    assert.equal(result.input.dismissedBatter, 'Batter A')
  })

  it('rejects invalid random values', () => {
    assert.throws(() => generateDelivery('Batter A', () => 1))
    assert.throws(() => generateDelivery('Batter A', () => -0.1))
  })
})

describe('Simulator batting rotation', () => {
  const delivery = (
    completedRuns: number,
    isWicket = false,
    dismissedBatter?: string,
  ): GeneratedDelivery => ({
    completedRuns,
    input: {
      batterRuns: completedRuns,
      extraRuns: 0,
      extraType: 'NONE',
      isWicket,
      wicketType: isWicket ? 'BOWLED' : undefined,
      dismissedBatter,
    },
  })

  it('swaps batters after odd completed runs', () => {
    const result = advanceBattingState(
      initialState,
      delivery(1),
      false,
    )

    assert.equal(result.striker, 'Batter B')
    assert.equal(result.nonStriker, 'Batter A')
  })

  it('does not swap batters after even completed runs', () => {
    const result = advanceBattingState(
      initialState,
      delivery(2),
      false,
    )

    assert.equal(result.striker, 'Batter A')
    assert.equal(result.nonStriker, 'Batter B')
  })

  it('swaps batters at the end of an over', () => {
    const result = advanceBattingState(
      initialState,
      delivery(0),
      true,
    )

    assert.equal(result.striker, 'Batter B')
    assert.equal(result.nonStriker, 'Batter A')
  })

  it('replaces the dismissed striker', () => {
    const result = advanceBattingState(
      initialState,
      delivery(0, true, 'Batter A'),
      false,
    )

    assert.equal(result.striker, 'Batter C')
    assert.equal(result.nonStriker, 'Batter B')
    assert.equal(result.nextBatterIndex, 3)
  })

  it('replaces the dismissed non-striker', () => {
    const result = advanceBattingState(
      initialState,
      delivery(0, true, 'Batter B'),
      false,
    )

    assert.equal(result.striker, 'Batter A')
    assert.equal(result.nonStriker, 'Batter C')
    assert.equal(result.nextBatterIndex, 3)
  })

  it('does not invent a batter when the lineup is exhausted', () => {
    const exhaustedState: BattingState = {
      ...initialState,
      striker: 'Batter E',
      nonStriker: 'Batter D',
      nextBatterIndex: 5,
    }

    const result = advanceBattingState(
      exhaustedState,
      delivery(0, true, 'Batter E'),
      false,
    )

    assert.equal(result.striker, 'Batter E')
    assert.equal(result.nonStriker, 'Batter D')
    assert.equal(result.nextBatterIndex, 5)
  })
})
