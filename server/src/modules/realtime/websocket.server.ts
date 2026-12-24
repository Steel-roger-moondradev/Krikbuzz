import type { Server } from 'node:http'
import { URL } from 'node:url'
import { WebSocket, WebSocketServer } from 'ws'
import { prisma } from '../../config/prisma.js'
import { env } from '../../config/env.js'
import { subscribeToMatch, type BallEvent, type MatchEvent } from './event-bus.js'
import { OrderedEventBuffer } from './ordered-event-buffer.js'

const MAX_REPLAY_PAGE = 500

function send(socket: WebSocket, value: unknown): void {
  if (socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(value))
  }
}

function replayEvent(matchId: string, ball: {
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
}): BallEvent {
  return {
    type: 'ball',
    matchId,
    seq: ball.seq,
    innings: ball.innings,
    ball: { ...ball, createdAt: ball.createdAt.toISOString() },
  }
}

export function attachWebSocketServer(server: Server): () => Promise<void> {
  const wss = new WebSocketServer({ noServer: true })
  const connectionContext = new WeakMap<WebSocket, { matchId: string; since: number }>()

  server.on('upgrade', (request, socket, head) => {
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
    if (origin && origin !== new URL(env.CLIENT_URL).origin) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n')
      socket.destroy()
      return
    }

    const matchId = url.searchParams.get('matchId')?.trim()
    const sinceRaw = url.searchParams.get('since') ?? '0'
    const since = Number(sinceRaw)

    if (!matchId || matchId.length > 64 || !/^\d+$/.test(sinceRaw) || !Number.isSafeInteger(since) || since < 0) {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n')
      socket.destroy()
      return
    }

    wss.handleUpgrade(request, socket, head, (webSocket) => {
      connectionContext.set(webSocket, { matchId, since })
      wss.emit('connection', webSocket, request)
    })
  })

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

    const unsubscribe = subscribeToMatch(matchId, (event: MatchEvent) => {
      if (event.type === 'chat' || event.type === 'commentary' || event.type === 'summary') {
        send(webSocket, event)
        return
      }
      if (event.seq <= cursor) return
      if (replaying) {
        buffered.push(event)
        return
      }
      orderedBuffer?.push(event)
    })

    webSocket.on('close', () => {
      closed = true
      unsubscribe()
    })
    webSocket.on('error', () => {
      closed = true
      unsubscribe()
    })

    void (async () => {
      try {
        const match = await prisma.match.findUnique({ where: { id: matchId } })
        if (!match || closed) {
          webSocket.close(1008, 'Match not found')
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

        while (!closed) {
          const page = await prisma.ball.findMany({
            where: { matchId, seq: { gt: cursor } },
            orderBy: { seq: 'asc' },
            take: MAX_REPLAY_PAGE,
          })
          if (page.length === 0) break

          for (const ball of page) {
            if (ball.seq <= cursor) continue
            const event = replayEvent(matchId, ball)
            send(webSocket, event)
            cursor = ball.seq
          }

          if (page.length < MAX_REPLAY_PAGE) break
        }

        // Flush live events that arrived while the database replay was running.
        buffered.sort((a, b) => a.seq - b.seq)
        orderedBuffer = new OrderedEventBuffer(cursor, (event) => {
          cursor = event.seq
          send(webSocket, event)
        })
        replaying = false
        for (const event of buffered) orderedBuffer.push(event)
        buffered.length = 0
        cursor = orderedBuffer.lastSequence
        send(webSocket, { type: 'ready', matchId, since: cursor })
      } catch (error) {
        console.error('[WebSocket] Replay failed:', error)
        webSocket.close(1011, 'Unable to replay match events')
      }
    })()
  })

  return async () => {
    for (const client of wss.clients) client.close(1001, 'Server shutting down')
    await new Promise<void>((resolve) => wss.close(() => resolve()))
  }
}
