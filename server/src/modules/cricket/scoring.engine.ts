
import type {
  CricketExtraType,
  DeliveryInput,
  DeliveryResult,
  InningsScore,
} from './scoring.types.js'

const MAX_WICKETS = 10

function validateScore(score: InningsScore): void {
  if (
    !Number.isInteger(score.runs) ||
    score.runs < 0 ||
    !Number.isInteger(score.wickets) ||
    score.wickets < 0 ||
    score.wickets > MAX_WICKETS ||
    !Number.isInteger(score.legalBalls) ||
    score.legalBalls < 0
  ) {
    throw new Error('Invalid innings score')
  }
}

function validateDelivery(input: DeliveryInput): void {
  if (
    !Number.isInteger(input.batterRuns) ||
    input.batterRuns < 0 ||
    !Number.isInteger(input.extraRuns) ||
    input.extraRuns < 0
  ) {
    throw new Error('Runs must be non-negative integers')
  }

  if (
    input.extraType === 'NONE' &&
    input.extraRuns !== 0
  ) {
    throw new Error('A normal delivery cannot contain extras')
  }

  if (
    (input.extraType === 'WIDE' ||
      input.extraType === 'NO_BALL') &&
    input.extraRuns < 1
  ) {
    throw new Error('Wide and no-ball must include at least one extra run')
  }

  if (
    (input.extraType === 'WIDE' ||
      input.extraType === 'BYE' ||
      input.extraType === 'LEG_BYE') &&
    input.batterRuns !== 0
  ) {
    throw new Error('Batter runs are not allowed for this extra type')
  }

  if (
    input.isWicket &&
    (!input.wicketType?.trim() || !input.dismissedBatter?.trim())
  ) {
    throw new Error('Wicket type and dismissed batter are required')
  }

  if (!input.isWicket && (input.wicketType || input.dismissedBatter)) {
    throw new Error('Wicket details cannot exist without a wicket')
  }
}

export function isLegalDelivery(
  extraType: CricketExtraType,
): boolean {
  return extraType !== 'WIDE' && extraType !== 'NO_BALL'
}

export function applyDelivery(
  current: InningsScore,
  input: DeliveryInput,
): DeliveryResult {
  validateScore(current)
  validateDelivery(input)

  if (current.wickets >= MAX_WICKETS) {
    throw new Error('Innings is already complete')
  }

  const legal = isLegalDelivery(input.extraType)
  const totalRuns = input.batterRuns + input.extraRuns

  const nextScore: InningsScore = {
    runs: current.runs + totalRuns,
    wickets: current.wickets + (input.isWicket ? 1 : 0),
    legalBalls: current.legalBalls + (legal ? 1 : 0),
  }

  return {
    batterRuns: input.batterRuns,
    extraRuns: input.extraRuns,
    totalRuns,
    extraType: input.extraType,
    isLegalDelivery: legal,
    isWicket: input.isWicket,
    wicketType: input.wicketType?.trim() || null,
    dismissedBatter: input.dismissedBatter?.trim() || null,

    // Over numbering is one-based.
    overNumber: Math.floor(current.legalBalls / 6) + 1,

    // Legal ball position within the over.
    ballInOver: (current.legalBalls % 6) + 1,

    score: nextScore,
  }
}
