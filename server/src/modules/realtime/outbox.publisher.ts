import { prisma } from '../../config/prisma.js'
import { publishBallEvent, type BallEvent } from './event-bus.js'

const POLL_INTERVAL_MS = 300
const STALE_LOCK_MS = 30_000

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

function isBallEvent(value: unknown): value is BallEvent {
  if (!value || typeof value !== 'object') return false
  const event = value as Partial<BallEvent>
  return event.type === 'ball'
    && typeof event.matchId === 'string'
    && Number.isInteger(event.seq)
    && !!event.ball
}

export function startOutboxPublisher(): () => Promise<void> {
  let stopped = false

  const runner = (async () => {
    while (!stopped) {
      try {
        const staleBefore = new Date(Date.now() - STALE_LOCK_MS)
        await prisma.outboxEvent.updateMany({
          where: { status: 'PROCESSING', lockedAt: { lt: staleBefore } },
          data: { status: 'PENDING', lockedAt: null },
        })

        const candidate = await prisma.outboxEvent.findFirst({
          where: { status: 'PENDING', availableAt: { lte: new Date() } },
          orderBy: { createdAt: 'asc' },
        })

        if (!candidate) {
          await sleep(POLL_INTERVAL_MS)
          continue
        }

        const claimed = await prisma.outboxEvent.updateMany({
          where: { id: candidate.id, status: 'PENDING' },
          data: {
            status: 'PROCESSING',
            lockedAt: new Date(),
            attempts: { increment: 1 },
          },
        })
        if (claimed.count !== 1) continue

        try {
          if (!isBallEvent(candidate.payload)) {
            throw new Error(`Unsupported outbox payload: ${candidate.id}`)
          }
          await publishBallEvent(candidate.payload)
          await prisma.outboxEvent.update({
            where: { id: candidate.id },
            data: {
              status: 'PUBLISHED',
              publishedAt: new Date(),
              lockedAt: null,
              lastError: null,
            },
          })
        } catch (error) {
          const attempts = candidate.attempts + 1
          const delay = Math.min(1_000 * 2 ** Math.min(attempts - 1, 5), 30_000)
          await prisma.outboxEvent.update({
            where: { id: candidate.id },
            data: {
              status: 'PENDING',
              lockedAt: null,
              availableAt: new Date(Date.now() + delay),
              lastError: error instanceof Error ? error.message.slice(0, 1000) : 'Unknown publish error',
            },
          })
          console.error('[Outbox] Publish failed; event will retry:', error)
        }
      } catch (error) {
        console.error('[Outbox] Worker error:', error)
        await sleep(1_000)
      }
    }
  })()

  return async () => {
    stopped = true
    await runner
  }
}
