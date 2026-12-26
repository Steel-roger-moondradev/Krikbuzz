import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import { pinoHttp } from 'pino-http'
import { allowedClientOrigins } from './config/env.js'
import healthRouter from './routes/health.routes.js'
import { errorHandler, notFoundHandler } from './middleware/error.middleware.js'
import authRouter from './modules/auth/auth.routes.js'
import matchRouter from './modules/matches/match.routes.js'
import communityRouter from './modules/community/community.routes.js'
import aiRouter from './modules/ai/ai.routes.js'
import adminRouter from './modules/admin/admin.routes.js'

const app = express()

app.use(helmet())
app.use(cors({
  origin(origin, callback) {
    // Non-browser clients may omit Origin; browser origins must be allowlisted.
    if (!origin || allowedClientOrigins.includes(origin)) {
      callback(null, true)
      return
    }
    callback(new Error('Origin is not allowed by CORS'))
  },
  credentials: true,
}))
app.use(express.json({ limit: '1mb' }))
app.use(pinoHttp())

app.use('/api/health', healthRouter)
app.use('/api/auth', authRouter)
app.use('/api/admin', adminRouter)
app.use('/api/matches', communityRouter)
app.use('/api/matches', matchRouter)
app.use('/api/matches', aiRouter)

app.use(notFoundHandler)
app.use(errorHandler)

export default app
