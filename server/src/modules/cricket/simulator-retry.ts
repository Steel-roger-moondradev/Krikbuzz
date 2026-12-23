/** Exponential retry delay, capped to avoid unbounded waits. */
export function getSimulatorRetryDelay(
  consecutiveFailures: number,
  baseDelayMs = 1_000,
  maxDelayMs = 10_000,
): number {
  if (!Number.isInteger(consecutiveFailures) || consecutiveFailures < 1) {
    throw new Error('consecutiveFailures must be a positive integer')
  }
  if (!Number.isFinite(baseDelayMs) || baseDelayMs < 1) {
    throw new Error('baseDelayMs must be a positive number')
  }
  if (!Number.isFinite(maxDelayMs) || maxDelayMs < baseDelayMs) {
    throw new Error('maxDelayMs must be greater than or equal to baseDelayMs')
  }

  return Math.min(baseDelayMs * 2 ** (consecutiveFailures - 1), maxDelayMs)
}
