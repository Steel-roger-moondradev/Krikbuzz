import { z } from 'zod'

export const predictionSchema = z.object({
  innings: z.number().int().min(1).max(2),
  over: z.number().int().min(1).max(20),
  bucket: z.enum(['RUNS_0_5', 'RUNS_6_10', 'RUNS_11_15', 'RUNS_16_PLUS']),
})
export const chatSchema = z.object({ text: z.string().trim().min(1).max(500) })
export const matchIdSchema = z.object({ id: z.string().trim().min(1).max(64) })
