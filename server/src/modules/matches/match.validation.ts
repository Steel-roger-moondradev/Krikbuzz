
import { z } from 'zod'

export const matchParamsSchema = z.object({
  id: z.string().trim().min(1).max(64),
})

export const matchListQuerySchema = z.object({
  status: z
    .enum(['SCHEDULED', 'LIVE', 'COMPLETED', 'ABANDONED'])
    .optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
})

export const ballHistoryQuerySchema = z.object({
  since: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(100).default(50),
})
