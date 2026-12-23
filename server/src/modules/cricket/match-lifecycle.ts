import type { InningsScore } from './scoring.types.js'

export type DeliveryLifecycle =
  | 'CONTINUE'
  | 'START_SECOND_INNINGS'
  | 'MATCH_COMPLETED'

export const MAX_OVERS = 20
export const MAX_LEGAL_BALLS = MAX_OVERS * 6

/**
 * Determines the match-level transition after a delivery has been scored.
 * Innings one completion starts the chase; it does not complete the match.
 */
export function getDeliveryLifecycle(
  innings: number,
  score: InningsScore,
  target: number | null,
): DeliveryLifecycle {
  if (innings !== 1 && innings !== 2) {
    throw new Error('Only innings 1 and 2 are supported')
  }

  if (innings === 1) {
    return score.wickets >= 10 || score.legalBalls >= MAX_LEGAL_BALLS
      ? 'START_SECOND_INNINGS'
      : 'CONTINUE'
  }

  if (target === null || !Number.isInteger(target) || target < 1) {
    throw new Error('A valid target is required for the second innings')
  }

  // Reaching the target takes precedence over the innings-ending checks.
  if (score.runs >= target) {
    return 'MATCH_COMPLETED'
  }

  if (score.wickets >= 10 || score.legalBalls >= MAX_LEGAL_BALLS) {
    return 'MATCH_COMPLETED'
  }

  return 'CONTINUE'
}
