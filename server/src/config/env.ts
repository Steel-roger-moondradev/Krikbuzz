
import 'dotenv/config'
import { z } from 'zod'

const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),

  PORT: z.coerce.number().int().min(1).max(65535).default(5000),

  CLIENT_URL: z.string().default('http://localhost:5173'),

  DATABASE_URL: z.url(),
  DIRECT_URL: z.url(),

  JWT_SECRET: z.string().min(32),
  REDIS_URL: z.url().optional(),
  GROQ_API_KEY: z.string().min(1).optional(),
  GROQ_MODEL: z.string().default('llama-3.3-70b-versatile'),
JWT_EXPIRES_IN: z.enum(['15m', '1h', '1d', '7d']).default('1d'),
})

const result = envSchema.safeParse(process.env)

if (!result.success) {
  const errors = result.error.issues
    .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
    .join('\n')

  throw new Error(`Invalid environment configuration:\n${errors}`)
}

export const env = result.data

export const allowedClientOrigins = env.CLIENT_URL
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean)
  .map((origin) => {
    try {
      return new URL(origin).origin
    } catch {
      throw new Error(`Invalid CLIENT_URL origin: ${origin}`)
    }
  })
