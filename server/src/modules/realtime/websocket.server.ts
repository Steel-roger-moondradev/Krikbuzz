
import type { Server } from 'node:http'
import { URL } from 'node:url'
import { WebSocket, WebSocketServer } from 'ws'
import { prisma } from '../../config/prisma.js'
import { allowedClientOrigins } from '../../config/env.js'
import {
  subscribeToMatch,
  type BallEvent,
  type MatchEvent,
} from './event-bus.js'
import { OrderedEventBuffer } from './ordered-event-buffer.js'

const MAX_REPLAY_PAGE = 500
const HEARTBEAT_INTERVAL_MS = 30_000

interface ConnectionContext {
  matchId: string
  since: number
}

type ReplayBallEvent = BallEvent & {
  deliveryMode: 'replay'
}

type LiveBallEvent = BallEvent & {
  deliveryMode: 'live'
  sentAt: string
}

function send(socket: WebSocket, value: unknown): void {
  if (socket.readyState !== WebSocket.OPEN) return

  try {
    socket.send(JSON.stringify(value))
  } catch (error) {
    console.error('[WebSocket] Send failed:', error)
  }
}

function replayEvent(
  matchId: string,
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
    createdAt: Date
  },
): ReplayBallEvent {
  return {
    type: 'ball',
    matchId,
    seq: ball.seq,
    innings: ball.innings,
    ball: {
      ...ball,
      createdAt: ball.createdAt.toISOString(),
    },
    deliveryMode: 'replay',
  }
}

function liveEvent(event: BallEvent): LiveBallEvent {
  return {
    ...event,
    deliveryMode: 'live',
    sentAt: new Date().toISOString(),
  }
}

export function attachWebSocketServer(
  server: Server,
): () => Promise<void> {
  const wss = new WebSocketServer({ noServer: true })

  const connectionContext = new WeakMap<WebSocket, ConnectionContext>()
  const heartbeatState = new WeakMap<WebSocket, boolean>()

  const handleUpgrade = (
    request: import('node:http').IncomingMessage,
    socket: import('node:stream').Duplex,
    head: Buffer,
  ) => {
    let url: URL

    try {
      url = new URL(request.url ?? '/', 'http://localhost')
    } catch {
      socket.destroy()
      return
    }

    if (url.pathname !== '/ws') {
      socket.destroy()
      return
    }

    const origin = request.headers.origin

    if (origin && !allowedClientOrigins.includes(origin)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n')
      socket.destroy()
      return
    }

    const matchId = url.searchParams.get('matchId')?.trim()
    const sinceRaw = url.searchParams.get('since') ?? '0'
    const since = Number(sinceRaw)

    if (
      !matchId ||
      matchId.length > 64 ||
      !/^\d+$/.test(sinceRaw) ||
      !Number.isSafeInteger(since) ||
      since < 0
    ) {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n')
      socket.destroy()
      return
    }

    wss.handleUpgrade(request, socket, head, (webSocket) => {
      connectionContext.set(webSocket, { matchId, since })
      wss.emit('connection', webSocket, request)
    })
  }

  server.on('upgrade', handleUpgrade)

  const heartbeatTimer = setInterval(() => {
    for (const client of wss.clients) {
      if (client.readyState !== WebSocket.OPEN) continue

      if (heartbeatState.get(client) === false) {
        client.terminate()
        continue
      }

      heartbeatState.set(client, false)

      try {
        client.ping()
      } catch {
        client.terminate()
      }
    }
  }, HEARTBEAT_INTERVAL_MS)

  heartbeatTimer.unref()

  wss.on('connection', (webSocket) => {
    const context = connectionContext.get(webSocket)

    if (!context) {
      webSocket.close(1008, 'Invalid connection context')
      return
    }

    const { matchId } = context

    let cursor = context.since
    let replaying = true
    let closed = false

    const buffered: BallEvent[] = []
    let orderedBuffer: OrderedEventBuffer<BallEvent> | undefined

    heartbeatState.set(webSocket, true)

    webSocket.on('pong', () => {
      heartbeatState.set(webSocket, true)
    })

    let unsubscribe = () => {}

    const cleanup = () => {
      if (closed) return

      closed = true
      unsubscribe()
      heartbeatState.delete(webSocket)
    }

    unsubscribe = subscribeToMatch(
      matchId,
      (event: MatchEvent) => {
        if (closed) return

        if (event.type === 'reset') {
          send(webSocket, event)
          // The ball sequence is reset with the match. Force clients to replay
          // from sequence zero rather than retaining the previous match cursor.
          webSocket.close(4003, 'Match reset; replay from the beginning')
          return
        }

        if (
          event.type === 'chat' ||
          event.type === 'commentary' ||
          event.type === 'summary'
        ) {
          send(webSocket, event)
          return
        }

        if (event.seq <= cursor) return

        if (replaying) {
          buffered.push(event)
          return
        }

        orderedBuffer?.push(event)

        if (orderedBuffer?.hasGap) {
          console.warn(
            `[WebSocket] Sequence gap for match ${matchId}; ` +
              `expected ${orderedBuffer.expectedSequence}, ` +
              `pending ${orderedBuffer.pendingCount}`,
          )

          webSocket.close(4001, 'Sequence gap; replay required')
        }
      },
    )

    webSocket.on('close', cleanup)
    webSocket.on('error', cleanup)

    void (async () => {
      try {
        const match = await prisma.match.findUnique({
          where: { id: matchId },
        })

        if (!match || closed) {
          if (!closed) {
            webSocket.close(1008, 'Match not found')
          }
          return
        }

        send(webSocket, {
          type: 'snapshot',
          match: {
            id: match.id,
            title: match.title,
            teamA: match.teamA,
            teamB: match.teamB,
            status: match.status,
            currentInnings: match.currentInnings,
            runs: match.runs,
            wickets: match.wickets,
            legalBalls: match.legalBalls,
            target: match.target,
          },
        })

        // Replay persisted deliveries in sequence order.
        while (!closed) {
          const page = await prisma.ball.findMany({
            where: {
              matchId,
              seq: { gt: cursor },
            },
            orderBy: {
              seq: 'asc',
            },
            take: MAX_REPLAY_PAGE,
          })

          if (closed || page.length === 0) break

          for (const ball of page) {
            if (closed) break
            if (ball.seq <= cursor) continue

            // Historical events are explicitly classified as replay.
            send(webSocket, replayEvent(matchId, ball))
            cursor = ball.seq
          }

          if (page.length < MAX_REPLAY_PAGE) break
        }

        if (closed) return

        // Process events published while database replay was running.
        buffered.sort((a, b) => a.seq - b.seq)

        orderedBuffer = new OrderedEventBuffer<BallEvent>(
          cursor,
          (event) => {
            if (closed) return

            cursor = event.seq

            // Live events receive a server timestamp at send time.
            send(webSocket, liveEvent(event))
          },
        )

        replaying = false

        for (const event of buffered) {
          if (closed) break
          orderedBuffer.push(event)
        }

        buffered.length = 0

        if (closed) return

        if (orderedBuffer.hasGap) {
          console.warn(
            `[WebSocket] Replay incomplete for match ${matchId}; ` +
              `expected ${orderedBuffer.expectedSequence}, ` +
              `pending ${orderedBuffer.pendingCount}`,
          )

          webSocket.close(4001, 'Replay incomplete; retry required')
          return
        }

        cursor = orderedBuffer.lastSequence

        send(webSocket, {
          type: 'ready',
          matchId,
          since: cursor,
        })
      } catch (error) {
        console.error('[WebSocket] Replay failed:', error)

        if (!closed) {
          webSocket.close(1011, 'Unable to replay match events')
        }
      }
    })()
  })

  return async () => {
    clearInterval(heartbeatTimer)
    server.off('upgrade', handleUpgrade)

    for (const client of wss.clients) {
      client.close(1001, 'Server shutting down')
    }

    await new Promise<void>((resolve) => {
      wss.close(() => resolve())
    })
  }
}
