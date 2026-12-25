#!/usr/bin/env node
/**
 * WebSocket smoke/load test for Krikbuzz Live.
 *
 * Usage:
 *   WS_URL=wss://api.example.com/ws MATCH_ID=demo CLIENTS=50 DURATION_SECONDS=60 node scripts/ws-load-test.mjs
 *
 * Requires the root workspace dependency `ws` (already a server dependency).
 * The test measures observed client-side event delivery latency, sequence gaps,
 * duplicates, successful connections, reconnect attempts and process memory.
 */
import WebSocket from 'ws'
import os from 'node:os'
import { performance } from 'node:perf_hooks'

const baseUrl = process.env.WS_URL
const matchId = process.env.MATCH_ID || 'demo'
const clients = Number(process.env.CLIENTS || 50)
const durationSeconds = Number(process.env.DURATION_SECONDS || 60)
const reconnectEveryMs = Number(process.env.RECONNECT_EVERY_MS || 0)

if (!baseUrl) {
  console.error('WS_URL is required, e.g. wss://your-service.onrender.com/ws')
  process.exit(2)
}
if (!Number.isInteger(clients) || clients < 1 || clients > 500) {
  console.error('CLIENTS must be an integer between 1 and 500')
  process.exit(2)
}

const stats = {
  attemptedConnections: 0,
  successfulConnections: 0,
  connectionFailures: 0,
  reconnectAttempts: 0,
  reconnectSuccesses: 0,
  events: 0,
  duplicates: 0,
  sequenceGaps: 0,
  latenciesMs: [],
}
const clientStates = Array.from({ length: clients }, () => ({
  socket: null,
  lastSeq: 0,
  seen: new Set(),
  reconnecting: false,
  stopped: false,
}))
const start = performance.now()
let finished = false

function connect(index, isReconnect = false) {
  const state = clientStates[index]
  if (finished || state.stopped) return
  stats.attemptedConnections++
  if (isReconnect) stats.reconnectAttempts++
  const url = new URL(baseUrl)
  url.searchParams.set('matchId', matchId)
  url.searchParams.set('since', String(state.lastSeq))
  const socket = new WebSocket(url)
  state.socket = socket

  socket.on('open', () => {
    stats.successfulConnections++
    if (isReconnect) stats.reconnectSuccesses++
    state.reconnecting = false
  })
  socket.on('message', (raw) => {
    let event
    try { event = JSON.parse(raw.toString()) } catch { return }
    if (event.type !== 'ball' || !Number.isSafeInteger(event.seq)) return
    const seq = event.seq
    stats.events++
    if (state.seen.has(seq) || seq <= state.lastSeq) {
      stats.duplicates++
      return
    }
    if (state.lastSeq > 0 && seq > state.lastSeq + 1) {
      stats.sequenceGaps += seq - state.lastSeq - 1
    }
    state.lastSeq = Math.max(state.lastSeq, seq)
    state.seen.add(seq)
    // Keep memory bounded for long-running tests.
    if (state.seen.size > 5000) {
      const oldest = state.seen.values().next().value
      state.seen.delete(oldest)
    }
    if (event.ball?.createdAt) {
      const createdAt = Date.parse(event.ball.createdAt)
      if (Number.isFinite(createdAt)) {
        const latency = Date.now() - createdAt
        if (latency >= 0 && latency < 120_000) stats.latenciesMs.push(latency)
      }
    }
  })
  socket.on('error', () => { stats.connectionFailures++ })
  socket.on('close', () => {
    if (finished || state.stopped || state.reconnecting) return
    state.reconnecting = true
    setTimeout(() => connect(index, true), 500 + Math.random() * 500).unref()
  })
}

for (let i = 0; i < clients; i++) connect(i)

const forcedReconnectTimer = reconnectEveryMs > 0
  ? setInterval(() => {
      for (const state of clientStates) {
        if (state.socket?.readyState === WebSocket.OPEN) state.socket.close(4000, 'load test reconnect')
      }
    }, reconnectEveryMs)
  : null

await new Promise((resolve) => setTimeout(resolve, durationSeconds * 1000))
finished = true
if (forcedReconnectTimer) clearInterval(forcedReconnectTimer)
for (const state of clientStates) {
  state.stopped = true
  state.socket?.terminate()
}

const sorted = stats.latenciesMs.sort((a, b) => a - b)
const percentile = (p) => sorted.length
  ? sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)]
  : null
const elapsedSeconds = (performance.now() - start) / 1000
const memory = process.memoryUsage()
const report = {
  target: { url: baseUrl, matchId, clients, durationSeconds },
  elapsedSeconds: Number(elapsedSeconds.toFixed(2)),
  connections: {
    attempted: stats.attemptedConnections,
    successful: stats.successfulConnections,
    failures: stats.connectionFailures,
    reconnectAttempts: stats.reconnectAttempts,
    reconnectSuccesses: stats.reconnectSuccesses,
  },
  delivery: {
    receivedBallEvents: stats.events,
    sequenceGaps: stats.sequenceGaps,
    duplicates: stats.duplicates,
    measuredLatencySamples: sorted.length,
    latencyMs: {
      p50: percentile(0.50),
      p95: percentile(0.95),
      p99: percentile(0.99),
      max: sorted.length ? sorted[sorted.length - 1] : null,
    },
  },
  process: {
    rssBytes: memory.rss,
    heapUsedBytes: memory.heapUsed,
    hostCpuCount: os.cpus().length,
    note: 'These are load-generator process metrics, not backend host metrics.',
  },
  limitations: [
    'Latency uses server event createdAt to client receive time; clock skew affects results.',
    'No ball events means no delivery latency sample.',
    'Backend CPU and memory require provider-side metrics and are not inferred here.',
  ],
}
console.log(JSON.stringify(report, null, 2))
