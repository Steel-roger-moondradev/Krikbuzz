
import type { DeliveryInput } from './scoring.types.js'

export interface BattingState {
  striker: string
  nonStriker: string
  nextBatterIndex: number
  battingLineup: string[]
}

export interface GeneratedDelivery {
  input: DeliveryInput
  completedRuns: number
}

export interface DeliveryStateResult {
  striker: string
  nonStriker: string
  nextBatterIndex: number
}

type Outcome = {
  weight: number
  create: () => Omit<GeneratedDelivery, 'input'> & {
    input: Omit<DeliveryInput, 'dismissedBatter'>
  }
}

const OUTCOMES: Outcome[] = [
  { weight: 28, create: () => ({ input: { batterRuns: 0, extraRuns: 0, extraType: 'NONE', isWicket: false }, completedRuns: 0 }) },
  { weight: 25, create: () => ({ input: { batterRuns: 1, extraRuns: 0, extraType: 'NONE', isWicket: false }, completedRuns: 1 }) },
  { weight: 12, create: () => ({ input: { batterRuns: 2, extraRuns: 0, extraType: 'NONE', isWicket: false }, completedRuns: 2 }) },
  { weight: 2, create: () => ({ input: { batterRuns: 3, extraRuns: 0, extraType: 'NONE', isWicket: false }, completedRuns: 3 }) },
  { weight: 15, create: () => ({ input: { batterRuns: 4, extraRuns: 0, extraType: 'NONE', isWicket: false }, completedRuns: 4 }) },
  { weight: 8, create: () => ({ input: { batterRuns: 6, extraRuns: 0, extraType: 'NONE', isWicket: false }, completedRuns: 6 }) },
  { weight: 5, create: () => ({ input: { batterRuns: 0, extraRuns: 1, extraType: 'WIDE', isWicket: false }, completedRuns: 0 }) },
  { weight: 3, create: () => ({ input: { batterRuns: 0, extraRuns: 1, extraType: 'NO_BALL', isWicket: false }, completedRuns: 0 }) },
  { weight: 2, create: () => ({ input: { batterRuns: 0, extraRuns: 0, extraType: 'NONE', isWicket: true, wicketType: 'BOWLED' }, completedRuns: 0 }) },
]

export function generateDelivery(
  striker: string,
  random: () => number = Math.random,
): GeneratedDelivery {
  if (!striker.trim()) {
    throw new Error('Striker name is required')
  }

  const value = random()

  if (!Number.isFinite(value) || value < 0 || value >= 1) {
    throw new Error('Random function must return a value in [0, 1)')
  }

  const totalWeight = OUTCOMES.reduce(
    (total, outcome) => total + outcome.weight,
    0,
  )

  let threshold = value * totalWeight

  for (const outcome of OUTCOMES) {
    threshold -= outcome.weight

    if (threshold < 0) {
      const generated = outcome.create()

      return {
        input: {
          ...generated.input,
          dismissedBatter: generated.input.isWicket ? striker : undefined,
        },
        completedRuns: generated.completedRuns,
      }
    }
  }

  throw new Error('Unable to generate delivery outcome')
}

export function advanceBattingState(
  state: BattingState,
  delivery: GeneratedDelivery,
  overCompleted: boolean,
): DeliveryStateResult {
  const { input, completedRuns } = delivery

  if (!Number.isInteger(completedRuns) || completedRuns < 0) {
    throw new Error('Completed runs must be a non-negative integer')
  }

  if (
    state.battingLineup.length < 2 ||
    state.nextBatterIndex < 2 ||
    state.nextBatterIndex > state.battingLineup.length
  ) {
    throw new Error('Invalid batting state')
  }

  let striker = state.striker
  let nonStriker = state.nonStriker
  let nextBatterIndex = state.nextBatterIndex

  if (input.isWicket) {
    if (input.dismissedBatter === striker) {
      if (nextBatterIndex >= state.battingLineup.length) {
        return { striker, nonStriker, nextBatterIndex }
      }

      striker = state.battingLineup[nextBatterIndex]!
      nextBatterIndex += 1
    } else if (input.dismissedBatter === nonStriker) {
      if (nextBatterIndex >= state.battingLineup.length) {
        return { striker, nonStriker, nextBatterIndex }
      }

      nonStriker = state.battingLineup[nextBatterIndex]!
      nextBatterIndex += 1
    } else {
      throw new Error('Dismissed batter must be at one of the batting ends')
    }
  }

  if (completedRuns % 2 === 1) {
    ;[striker, nonStriker] = [nonStriker, striker]
  }

  if (overCompleted) {
    ;[striker, nonStriker] = [nonStriker, striker]
  }

  return { striker, nonStriker, nextBatterIndex }
}
