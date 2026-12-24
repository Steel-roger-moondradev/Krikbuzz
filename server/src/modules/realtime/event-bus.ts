import { EventEmitter } from 'node:events'
import Redis from 'ioredis'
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
  score?: { runs: number; wickets: number; legalBalls: number }
  matchCompleted?: boolean
}

export interface ChatEvent { type: 'chat'; matchId: string; message: { id: string; userId: string; userName: string; text: string; createdAt: string } }
export interface CommentaryEvent { type: 'commentary'; matchId: string; commentary: { id: string; content: string; model: string | null; createdAt: string; ball: { id: string; seq: number; innings: number; overNumber: number; totalRuns: number; isWicket: boolean; striker: string; bowler: string } | null } }
export interface SummaryEvent { type: 'summary'; matchId: string; innings: number; highlights: string[] }
export type MatchEvent = BallEvent | ChatEvent | CommentaryEvent | SummaryEvent

const CHANNEL = 'krikbuzz:match-events'
const localBus = new EventEmitter()
localBus.setMaxListeners(0)

let publisher: Redis | null = null
let subscriber: Redis | null = null

function dispatch(message: string): void {
  try {
    const event = JSON.parse(message) as MatchEvent
    if ((event.type === 'ball' || event.type === 'chat' || event.type === 'commentary' || event.type === 'summary') && typeof event.matchId === 'string') {
      localBus.emit(event.matchId, event)
    }
  } catch (error) {
    console.error('[Realtime] Ignoring malformed Redis event:', error)
  }
}

if (env.REDIS_URL) {
  publisher = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null })
  subscriber = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null })
  publisher.on('error', (error) => console.error('[Redis publisher]', error.message))
  subscriber.on('error', (error) => console.error('[Redis subscriber]', error.message))
  subscriber.on('message', (_channel, message) => dispatch(message))
  void subscriber.subscribe(CHANNEL).catch((error: unknown) => {
    console.error('[Redis] Subscription failed:', error)
  })
} else {
  console.warn('[Realtime] REDIS_URL is not configured; using single-process event delivery.')
}

export async function publishMatchEvent(event: MatchEvent): Promise<void> {
  const message = JSON.stringify(event)
  // Local delivery supports development without Redis. Redis extends delivery across instances.
  if (publisher) await publisher.publish(CHANNEL, message)
  else localBus.emit(event.matchId, event)
}

export const publishBallEvent = publishMatchEvent;

export function subscribeToMatch(
  matchId: string,
  listener: (event: MatchEvent) => void,
): () => void {
  localBus.on(matchId, listener)
  return () => localBus.off(matchId, listener)
}

export async function closeEventBus(): Promise<void> {
  await Promise.all([
    publisher?.quit().catch(() => undefined),
    subscriber?.quit().catch(() => undefined),
  ])
}
