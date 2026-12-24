import { z } from 'zod'

export const aiMatchParamsSchema = z.object({
  id: z.string().trim().min(1).max(64),
})

export const askMatchBodySchema = z.object({
  question: z.string().trim().min(3).max(500),
})
