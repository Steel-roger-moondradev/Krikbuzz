
import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import {pinoHttp} from 'pino-http'
import { env } from './config/env.js'
import healthRouter from './routes/health.routes.js'
import {
  errorHandler,
  notFoundHandler,
} from './middleware/error.middleware.js'

import authRouter from './modules/auth/auth.routes.js'
import matchRouter from './modules/matches/match.routes.js'


const app = express()

// Security headers
app.use(helmet())

// Allow requests from the frontend
app.use(
  cors({
    origin: env.CLIENT_URL,
    credentials: true,
  }),
)

// Request parsing
app.use(express.json({ limit: '1mb' }))

// HTTP request logging
app.use(pinoHttp())

// API routes
app.use('/api/health', healthRouter)
app.use('/api/auth', authRouter)
app.use('/api/matches', matchRouter)
// Unknown routes
app.use(notFoundHandler)

// Centralized error handling (must remain last)
app.use(errorHandler)

export default app
