
import { EventEmitter } from 'node:events'
import {Redis} from 'ioredis'
import { env } from '../../config/env.js'

export interface BallEvent {
  type: 'ball'
  matchId: string
  seq: number
  innings: number
  ball: {
    id: string
    seq: number
    innings: number
    overNumber: number
    battingTeam: string
    striker: string
    nonStriker: string
    bowler: string
    batterRuns: number
    extraRuns: number
    totalRuns: number
    extraType: string
    isLegalDelivery: boolean
    isWicket: boolean
    wicketType: string | null
    dismissedBatter: string | null
    createdAt: string
  }
  score?: {
    runs: number
    wickets: number
    legalBalls: number
  }
  matchCompleted?: boolean
}

export interface ChatEvent {
  type: 'chat'
  matchId: string
  message: {
    id: string
    userId: string
    userName: string
    text: string
    createdAt: string
  }
}

export interface CommentaryEvent {
  type: 'commentary'
  matchId: string
  commentary: {
    id: string
    content: string
    model: string | null
    createdAt: string
    ball: {
      id: string
      seq: number
      innings: number
      overNumber: number
      totalRuns: number
      isWicket: boolean
      striker: string
      bowler: string
    } | null
  }
}

export interface SummaryEvent {
  type: 'summary'
  matchId: string
  innings: number
  highlights: string[]
}

export interface MatchResetEvent {
  type: 'reset'
  matchId: string
}

export type MatchEvent =
  | BallEvent
  | ChatEvent
  | CommentaryEvent
  | SummaryEvent
  | MatchResetEvent

const CHANNEL = 'krikbuzz:match-events'

const localBus = new EventEmitter()
localBus.setMaxListeners(0)

let publisher: Redis | null = null
let subscriber: Redis | null = null
let subscriptionReady: Promise<void> = Promise.resolve()

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isMatchEvent(value: unknown): value is MatchEvent {
  if (!isRecord(value) || typeof value.matchId !== 'string') {
    return false
  }

  switch (value.type) {
    case 'ball':
      return (
        Number.isSafeInteger(value.seq) &&
        (value.seq as number) > 0 &&
        Number.isSafeInteger(value.innings) &&
        isRecord(value.ball) &&
        value.ball.seq === value.seq
      )

    case 'chat':
      return isRecord(value.message)

    case 'commentary':
      return isRecord(value.commentary)

    case 'summary':
      return (
        Number.isSafeInteger(value.innings) &&
        Array.isArray(value.highlights) &&
        value.highlights.every(
          (highlight) => typeof highlight === 'string',
        )
      )

    case 'reset':
      return true

    default:
      return false
  }
}

function dispatch(message: string): void {
  try {
    const parsed: unknown = JSON.parse(message)

    if (!isMatchEvent(parsed)) {
      console.error('[Realtime] Ignoring invalid Redis event')
      return
    }

    localBus.emit(parsed.matchId, parsed)
  } catch (error) {
    console.error('[Realtime] Ignoring malformed Redis event:', error)
  }
}

if (env.REDIS_URL) {
  publisher = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: null,
  })

  subscriber = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: null,
  })

  publisher.on('error', (error) => {
    console.error('[Redis publisher]', error.message)
  })

  subscriber.on('error', (error) => {
    console.error('[Redis subscriber]', error.message)
  })

  subscriber.on('message', (_channel, message) => {
    dispatch(message)
  })

  subscriptionReady = subscriber.subscribe(CHANNEL).then(() => {
    console.log('[Redis] Match event subscription ready')
  }).catch((error: unknown) => {
    console.error('[Redis] Subscription failed:', error)
    throw error
  })
} else {
  console.warn(
    '[Realtime] REDIS_URL is not configured; using single-process event delivery.',
  )
}

export async function waitForEventBusReady(): Promise<void> {
  await subscriptionReady
}

export async function publishMatchEvent(
  event: MatchEvent,
): Promise<void> {
  if (!isMatchEvent(event)) {
    throw new Error('Invalid match event')
  }

  const message = JSON.stringify(event)

  // Redis Pub/Sub distributes events to subscribers across instances.
  // Without Redis, use the local event bus for single-process development.
  if (publisher) {
    await publisher.publish(CHANNEL, message)
  } else {
    localBus.emit(event.matchId, event)
  }
}

export const publishBallEvent = publishMatchEvent

export function subscribeToMatch(
  matchId: string,
  listener: (event: MatchEvent) => void,
): () => void {
  localBus.on(matchId, listener)

  return () => {
    localBus.off(matchId, listener)
  }
}

export async function closeEventBus(): Promise<void> {
  const clients = [publisher, subscriber].filter(
    (client): client is Redis => client !== null,
  )

  publisher = null
  subscriber = null

  await Promise.all(
    clients.map((client) =>
      client.quit().catch(() => undefined),
    ),
  )
}
