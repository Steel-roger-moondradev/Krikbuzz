import type { RequestHandler } from 'express'
import { z } from 'zod'
import { prisma } from '../../config/prisma.js'
import { ApiError } from '../../middleware/error.middleware.js'
import { isCriticalGroqConfigured, isOptionalGroqConfigured } from '../ai/ai.provider.js'

const DEMO_MATCH_ID = 'demo'

const matchParamsSchema = z.object({
  id: z.string().trim().min(1).max(64),
})

const aiSettingsSchema = z.object({
  aiChatModerationEnabled: z.boolean().optional(),
  aiAskEnabled: z.boolean().optional(),
  aiCommentaryEnabled: z.boolean().optional(),
  aiInningsSummaryEnabled: z.boolean().optional(),
}).refine((value) => Object.keys(value).length > 0, 'At least one AI setting is required')

const settingsSelect = {
  aiChatModerationEnabled: true,
  aiAskEnabled: true,
  aiCommentaryEnabled: true,
  aiInningsSummaryEnabled: true,
} as const

async function getDemoMatchId(rawId: unknown): Promise<string> {
  const parsed = matchParamsSchema.safeParse({ id: rawId })
  if (!parsed.success) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid match ID')
  }
  if (parsed.data.id !== DEMO_MATCH_ID) {
    throw new ApiError(403, 'PUBLIC_AI_CONTROLS_UNAVAILABLE', 'Public AI controls are available only for the demo match.')
  }
  const match = await prisma.match.findUnique({
    where: { id: DEMO_MATCH_ID },
    select: { id: true },
  })
  if (!match) throw new ApiError(404, 'MATCH_NOT_FOUND', 'Demo match not found')
  return match.id
}

export const getPublicAiSettingsController: RequestHandler = async (req, res) => {
  const matchId = await getDemoMatchId(req.params.id)
  const match = await prisma.match.findUniqueOrThrow({
    where: { id: matchId },
    select: settingsSelect,
  })

  res.status(200).json({
    success: true,
    data: {
      settings: match,
      providers: {
        critical: { configured: isCriticalGroqConfigured(), features: ['chat moderation', 'Ask Match'] },
        optional: { configured: isOptionalGroqConfigured(), features: ['ball commentary', 'innings summary'] },
      },
    },
  })
}

export const updatePublicAiSettingsController: RequestHandler = async (req, res) => {
  const matchId = await getDemoMatchId(req.params.id)
  const parsed = aiSettingsSchema.safeParse(req.body)
  if (!parsed.success) {
    throw new ApiError(400, 'VALIDATION_ERROR', parsed.error.issues.map((issue) => issue.message).join(', '))
  }

  const updated = await prisma.match.update({
    where: { id: matchId },
    data: parsed.data,
    select: settingsSelect,
  })

  res.status(200).json({
    success: true,
    data: updated,
    message: 'Public AI feature settings updated.',
  })
}
