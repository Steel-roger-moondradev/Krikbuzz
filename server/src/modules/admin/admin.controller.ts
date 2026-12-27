import type { RequestHandler } from 'express'
import { prisma } from '../../config/prisma.js'
import { ApiError } from '../../middleware/error.middleware.js'
import { z } from 'zod'
import { isCriticalGroqConfigured, isOptionalGroqConfigured } from '../ai/ai.provider.js'

const DEMO_ID = 'demo'

async function requireDemo() {
  const match = await prisma.match.findUnique({
    where: { id: DEMO_ID },
    select: {
      id: true, title: true, status: true, simulatorPaused: true,
      currentInnings: true, runs: true, wickets: true, legalBalls: true,
      target: true, simulatorLeaseExpiresAt: true,
      aiChatModerationEnabled: true, aiAskEnabled: true, aiCommentaryEnabled: true, aiInningsSummaryEnabled: true,
    },
  })
  if (!match) throw new ApiError(404, 'DEMO_NOT_FOUND', 'Demo match not found. Seed the database first.')
  return match
}

export const getDemoControlController: RequestHandler = async (_req, res) => {
  res.json({ success: true, data: await requireDemo() })
}

export const startDemoController: RequestHandler = async (_req, res) => {
  const match = await requireDemo()
  if (match.status === 'COMPLETED') {
    throw new ApiError(409, 'MATCH_COMPLETED', 'Reset the demo match before starting it again.')
  }
  const updated = await prisma.match.update({
    where: { id: DEMO_ID },
    data: { status: 'LIVE', simulatorPaused: false },
    select: { id: true, status: true, simulatorPaused: true },
  })
  res.json({ success: true, data: updated, message: 'Demo simulator started/resumed.' })
}

export const pauseDemoController: RequestHandler = async (_req, res) => {
  await requireDemo()
  const updated = await prisma.match.update({
    where: { id: DEMO_ID },
    data: {
      simulatorPaused: true,
      simulatorLeaseId: null,
      simulatorLeaseExpiresAt: null,
    },
    select: { id: true, status: true, simulatorPaused: true },
  })
  res.json({ success: true, data: updated, message: 'Demo simulator paused.' })
}

export const resetDemoController: RequestHandler = async (_req, res) => {
  await prisma.$transaction(async (tx) => {
    const match = await tx.match.findUnique({
      where: { id: DEMO_ID },
      select: { id: true },
    })
    if (!match) throw new ApiError(404, 'DEMO_NOT_FOUND', 'Demo match not found. Run the database seed first.')

    // Acquire the match row lock and revoke the simulator lease before
    // deleting events. This prevents a concurrent tick from surviving reset.
    await tx.match.update({
      where: { id: DEMO_ID },
      data: {
        simulatorPaused: true,
        simulatorLeaseId: null,
        simulatorLeaseExpiresAt: null,
      },
    })

    await tx.commentary.deleteMany({ where: { matchId: DEMO_ID } })
    await tx.chatMessage.deleteMany({ where: { matchId: DEMO_ID } })
    await tx.prediction.deleteMany({ where: { matchId: DEMO_ID } })
    await tx.inningsSummary.deleteMany({ where: { matchId: DEMO_ID } })
    await tx.ball.deleteMany({ where: { matchId: DEMO_ID } })
    await tx.outboxEvent.deleteMany({
      where: { aggregateType: 'Match', aggregateId: DEMO_ID },
    })
    await tx.match.update({
      where: { id: DEMO_ID },
      data: {
        status: 'LIVE',
        simulatorPaused: true,
        currentInnings: 1,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        target: null,
        simulatorLeaseId: null,
        simulatorLeaseExpiresAt: null,
      },
    })
  }, { maxWait: 15000, timeout: 30000 })

  res.json({
    success: true,
    data: await requireDemo(),
    message: 'Demo match reset to 0/0 and left paused. Press Start to begin.',
  })
}

const aiSettingsSchema = z.object({
  aiChatModerationEnabled: z.boolean().optional(),
  aiAskEnabled: z.boolean().optional(),
  aiCommentaryEnabled: z.boolean().optional(),
  aiInningsSummaryEnabled: z.boolean().optional(),
}).refine((value) => Object.keys(value).length > 0, 'At least one AI setting is required')

export const getAiSettingsController: RequestHandler = async (_req, res) => {
  const match = await requireDemo()
  res.json({ success: true, data: {
    settings: {
      aiChatModerationEnabled: match.aiChatModerationEnabled,
      aiAskEnabled: match.aiAskEnabled,
      aiCommentaryEnabled: match.aiCommentaryEnabled,
      aiInningsSummaryEnabled: match.aiInningsSummaryEnabled,
    },
    providers: {
      critical: { configured: isCriticalGroqConfigured(), features: ['chat moderation', 'Ask Match'] },
      optional: { configured: isOptionalGroqConfigured(), features: ['ball commentary', 'innings summary'] },
    },
  } })
}

export const updateAiSettingsController: RequestHandler = async (req, res) => {
  const parsed = aiSettingsSchema.safeParse(req.body)
  if (!parsed.success) throw new ApiError(400, 'VALIDATION_ERROR', parsed.error.issues.map((issue) => issue.message).join(', '))
  await requireDemo()
  const updated = await prisma.match.update({
    where: { id: DEMO_ID },
    data: parsed.data,
    select: { aiChatModerationEnabled: true, aiAskEnabled: true, aiCommentaryEnabled: true, aiInningsSummaryEnabled: true },
  })
  res.json({ success: true, data: updated, message: 'AI feature settings updated.' })
}
