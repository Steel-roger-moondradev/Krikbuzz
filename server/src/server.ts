
import app from './app.js'
import { env } from './config/env.js'
import { disconnectDatabase } from './config/prisma.js'
import { startDemoSimulator } from './modules/cricket/simulator.service.js'

let stopSimulator: (() => void) | undefined
let shuttingDown = false

const server = app.listen(env.PORT, () => {
  console.log(`Krikbuzz API running on port ${env.PORT}`)
  console.log(`Environment: ${env.NODE_ENV}`)

  stopSimulator = startDemoSimulator()
  console.log('Demo cricket simulator started')
})


async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return
  shuttingDown = true

  console.log(`${signal} received. Shutting down...`)

  try {
    await stopSimulator?.()
    console.log('Simulator stopped')
  } catch (error) {
    console.error('Simulator shutdown error:', error)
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


process.on('SIGINT', () => {
  void shutdown('SIGINT')
})

process.on('SIGTERM', () => {
  void shutdown('SIGTERM')
})
