import { createServer } from 'node:http'
import app from './app.js'
import { env } from './config/env.js'
import { disconnectDatabase } from './config/prisma.js'
import { startDemoSimulator } from './modules/cricket/simulator.service.js'
import { closeEventBus, waitForEventBusReady } from './modules/realtime/event-bus.js'
import { startOutboxPublisher } from './modules/realtime/outbox.publisher.js'
import { attachWebSocketServer } from './modules/realtime/websocket.server.js'
import { closeCommunityResources } from './modules/community/community.service.js'
import { startCommentaryWorker } from './modules/ai/commentary.worker.js'
import { startInningsSummaryWorker } from './modules/ai/innings-summary.worker.js'

const server = createServer(app)
let stopSimulator: (() => Promise<void>) | undefined
let stopOutbox: (() => Promise<void>) | undefined
let stopWebSocket: (() => Promise<void>) | undefined
let stopCommentaryWorker: (() => Promise<void>) | undefined
let stopSummaryWorker: (() => Promise<void>) | undefined
let shuttingDown = false

async function startServer(): Promise<void> {
  // Do not accept traffic until this instance can receive Redis fan-out events.
  await waitForEventBusReady()

  server.listen(env.PORT, () => {
    console.log(`Krikbuzz API running on port ${env.PORT}`)
    console.log(`Environment: ${env.NODE_ENV}`)

    stopWebSocket = attachWebSocketServer(server)
    stopOutbox = startOutboxPublisher()
    stopSimulator = startDemoSimulator()
    stopCommentaryWorker = startCommentaryWorker()
    stopSummaryWorker = startInningsSummaryWorker()

    console.log('WebSocket server attached at /ws')
    console.log('Outbox publisher started')
    console.log('Demo cricket simulator started')
  })
}

void startServer().catch((error) => {
  console.error('[Startup] Unable to initialize realtime event bus:', error)
  process.exitCode = 1
})

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return
  shuttingDown = true
  console.log(`${signal} received. Shutting down...`)

  try {
    await stopSimulator?.()
    await stopOutbox?.()
    await stopCommentaryWorker?.()
    await stopSummaryWorker?.()
    await stopWebSocket?.()
    await closeEventBus()
    await closeCommunityResources()
    console.log('Simulator, outbox, AI workers, WebSocket and Redis stopped')
  } catch (error) {
    console.error('Application shutdown error:', error)
    process.exitCode = 1
  }

  server.close(async (error) => {
    if (error) {
      console.error('HTTP server shutdown error:', error)
      process.exitCode = 1
    }
    try {
      await disconnectDatabase()
      console.log('Database connection closed')
    } catch (dbError) {
      console.error('Database shutdown error:', dbError)
      process.exitCode = 1
    }
  })

  setTimeout(() => {
    console.error('Graceful shutdown timed out')
    process.exit(1)
  }, 15_000).unref()
}

process.on('SIGINT', () => void shutdown('SIGINT'))
process.on('SIGTERM', () => void shutdown('SIGTERM'))
