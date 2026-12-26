
import WebSocket from 'ws'
import os from 'node:os'
import { prisma } from '../src/config/prisma.js'

const WS_URL = process.env.WS_URL || 'ws://localhost:5000/ws'
const MATCH_ID = process.env.MATCH_ID || 'demo'
const CLIENTS = Number(process.env.CLIENTS || 50)
const DURATION_SECONDS = Number(process.env.DURATION_SECONDS || 60)
const RECONNECT_EVERY_MS = Number(process.env.RECONNECT_EVERY_MS || 15000)

if (
  !Number.isInteger(CLIENTS) ||
  CLIENTS < 1 ||
  !Number.isInteger(DURATION_SECONDS) ||
  DURATION_SECONDS < 1 ||
  !Number.isFinite(RECONNECT_EVERY_MS) ||
  RECONNECT_EVERY_MS < 0
) {
  throw new Error('Invalid load-test configuration')
}

const stats = {
  attempted: 0,
  successful: 0,
  failures: 0,
  reconnectAttempts: 0,
  reconnectSuccesses: 0,

  receivedBallEvents: 0,
  liveEvents: 0,
  replayEvents: 0,
  eventsWithoutDeliveryMode: 0,

  eventsWithSentAt: 0,
  eventsWithoutSentAt: 0,
  invalidSentAt: 0,
  futureSentAt: 0,

  gaps: 0,
  duplicates: 0,

  latencySamples: [],
}

const clientStates = []

let stopping = false
let reconnectTimer
let durationTimer
let shutdownPromise

async function getLatestSequence() {
  const latestBall = await prisma.ball.findFirst({
    where: { matchId: MATCH_ID },
    orderBy: { seq: 'desc' },
    select: { seq: true },
  })

  return latestBall?.seq ?? 0
}

function percentile(values, p) {
  if (values.length === 0) return null

  const sorted = [...values].sort((a, b) => a - b)
  const index = Math.ceil((p / 100) * sorted.length) - 1

  return sorted[Math.max(0, index)]
}

function recordLatency(event) {
  if (event.deliveryMode === 'live') {
    stats.liveEvents++
  } else if (event.deliveryMode === 'replay') {
    stats.replayEvents++
  } else {
    stats.eventsWithoutDeliveryMode++
    return
  }

  // Replay events are deliberately excluded from live latency.
  if (event.deliveryMode !== 'live') return

  if (!event.sentAt) {
    stats.eventsWithoutSentAt++
    return
  }

  stats.eventsWithSentAt++

  const sentAt = Date.parse(event.sentAt)

  if (!Number.isFinite(sentAt)) {
    stats.invalidSentAt++
    return
  }

  const latencyMs = Date.now() - sentAt

  if (latencyMs < 0) {
    stats.futureSentAt++
    return
  }

  // Reject implausibly old timestamps.
  if (latencyMs > 120000) {
    stats.invalidSentAt++
    return
  }

  stats.latencySamples.push(latencyMs)
}

function connectClient(state, isReconnect = false) {
  if (stopping || state.stopped || state.connecting) return

  state.connecting = true
  stats.attempted++

  if (isReconnect) {
    stats.reconnectAttempts++
  }

  const url = new URL(WS_URL)
  url.searchParams.set('matchId', MATCH_ID)
  url.searchParams.set('since', String(state.lastSeq))

  const socket = new WebSocket(url)
  state.socket = socket

  let opened = false
  let countedFailure = false

  socket.on('open', () => {
    opened = true
    state.connecting = false

    stats.successful++

    if (isReconnect) {
      stats.reconnectSuccesses++
    }
  })

  socket.on('message', (raw) => {
    let event

    try {
      event = JSON.parse(raw.toString())
    } catch {
      return
    }

    if (event.type !== 'ball' || !Number.isSafeInteger(event.seq)) {
      return
    }

    stats.receivedBallEvents++

    // Record delivery metadata before sequence filtering.
    recordLatency(event)

    // Ignore duplicate and out-of-order events.
    if (event.seq <= state.lastSeq || state.seen.has(event.seq)) {
      stats.duplicates++
      return
    }

    // Detect missing sequence numbers.
    if (event.seq > state.lastSeq + 1) {
      stats.gaps += event.seq - state.lastSeq - 1
    }

    state.lastSeq = event.seq
    state.seen.add(event.seq)
  })

  socket.on('error', (error) => {
    if (!opened && !countedFailure) {
      countedFailure = true
      stats.failures++
    }

    if (!stopping) {
      console.error(
        `[Client ${state.id}] WebSocket error: ${error.message}`,
      )
    }
  })

  socket.on('close', () => {
    state.connecting = false

    if (!opened && !countedFailure) {
      countedFailure = true
      stats.failures++
    }

    if (state.socket === socket) {
      state.socket = null
    }

    if (!stopping && !state.stopped && state.reconnecting) {
      state.reconnecting = false
      connectClient(state, true)
    }
  })
}

function reconnectAll() {
  for (const state of clientStates) {
    if (state.stopped || state.connecting || state.reconnecting) {
      continue
    }

    if (!state.socket || state.socket.readyState !== WebSocket.OPEN) {
      continue
    }

    state.reconnecting = true
    state.socket.close(4000, 'Load test reconnect')
  }
}

async function stopTest() {
  if (shutdownPromise) return shutdownPromise

  stopping = true

  shutdownPromise = (async () => {
    clearInterval(reconnectTimer)
    clearTimeout(durationTimer)

    for (const state of clientStates) {
      state.stopped = true
      state.reconnecting = false

      if (state.socket) {
        state.socket.removeAllListeners()
        state.socket.terminate()
        state.socket = null
      }
    }

    const samples = stats.latencySamples

    const report = {
      configuration: {
        url: WS_URL,
        matchId: MATCH_ID,
        clients: CLIENTS,
        durationSeconds: DURATION_SECONDS,
        reconnectEveryMs: RECONNECT_EVERY_MS,
      },

      connections: {
        attempted: stats.attempted,
        successful: stats.successful,
        failures: stats.failures,
        reconnectAttempts: stats.reconnectAttempts,
        reconnectSuccesses: stats.reconnectSuccesses,
      },

      events: {
        receivedBallEvents: stats.receivedBallEvents,
        liveEvents: stats.liveEvents,
        replayEvents: stats.replayEvents,
        eventsWithoutDeliveryMode: stats.eventsWithoutDeliveryMode,
        gaps: stats.gaps,
        duplicates: stats.duplicates,
      },

      timestampDiagnostics: {
        eventsWithSentAt: stats.eventsWithSentAt,
        eventsWithoutSentAt: stats.eventsWithoutSentAt,
        invalidSentAt: stats.invalidSentAt,
        futureSentAt: stats.futureSentAt,
      },

      latency: {
        measuredLatencySamples: samples.length,
        p50Ms: percentile(samples, 50),
        p95Ms: percentile(samples, 95),
        p99Ms: percentile(samples, 99),
        maxMs: samples.length ? Math.max(...samples) : null,
        averageMs: samples.length
          ? Number(
              (
                samples.reduce((sum, value) => sum + value, 0) /
                samples.length
              ).toFixed(2),
            )
          : null,
      },

      process: {
        rssMB: Number(
          (process.memoryUsage().rss / 1024 / 1024).toFixed(2),
        ),
        heapUsedMB: Number(
          (process.memoryUsage().heapUsed / 1024 / 1024).toFixed(2),
        ),
        cpuCount: os.cpus().length,
      },
    }

    console.log('\n========== WEBSOCKET LOAD TEST ==========')
    console.log(JSON.stringify(report, null, 2))
    console.log('=========================================\n')

    await prisma.$disconnect()
  })()

  return shutdownPromise
}

async function startTest() {
  const startSequence = await getLatestSequence()

  console.log('\nStarting WebSocket load test...')
  console.log(`Match ID: ${MATCH_ID}`)
  console.log(`Clients: ${CLIENTS}`)
  console.log(`Duration: ${DURATION_SECONDS}s`)
  console.log(`Reconnect interval: ${RECONNECT_EVERY_MS}ms`)
  console.log(`Starting sequence: ${startSequence}\n`)

  for (let i = 0; i < CLIENTS; i++) {
    const state = {
      id: i + 1,
      socket: null,
      lastSeq: startSequence,
      seen: new Set(),
      connecting: false,
      reconnecting: false,
      stopped: false,
    }

    clientStates.push(state)
    connectClient(state)
  }

  if (RECONNECT_EVERY_MS > 0) {
    reconnectTimer = setInterval(reconnectAll, RECONNECT_EVERY_MS)
  }

  durationTimer = setTimeout(() => {
    void stopTest()
  }, DURATION_SECONDS * 1000)
}

process.on('SIGINT', () => {
  void stopTest()
})

process.on('SIGTERM', () => {
  void stopTest()
})

startTest().catch(async (error) => {
  console.error('Failed to start load test:', error)

  await prisma.$disconnect().catch(() => undefined)
  process.exitCode = 1
})
