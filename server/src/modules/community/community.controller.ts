import type { RequestHandler } from 'express'
import { ApiError } from '../../middleware/error.middleware.js'
import { chatSchema, matchIdSchema, predictionSchema } from './community.validation.js'
import { createChatMessage, createPrediction, getLeaderboard, listChat } from './community.service.js'

export const createPredictionController: RequestHandler = async (req, res) => {
  const params = matchIdSchema.safeParse(req.params); const body = predictionSchema.safeParse(req.body)
  if (!params.success || !body.success) throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid prediction request')
  const prediction = await createPrediction(req.user!.id, params.data.id, { innings: body.data.innings, over: body.data.over, bucket: body.data.bucket })
  res.status(201).json({ success: true, data: prediction })
}
export const leaderboardController: RequestHandler = async (req, res) => {
  const params = matchIdSchema.safeParse(req.params); if (!params.success) throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid match ID')
  res.json({ success: true, data: await getLeaderboard(params.data.id) })
}
export const chatListController: RequestHandler = async (req, res) => {
  const params = matchIdSchema.safeParse(req.params); if (!params.success) throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid match ID')
  res.json({ success: true, data: await listChat(params.data.id) })
}
export const createChatController: RequestHandler = async (req, res) => {
  const params = matchIdSchema.safeParse(req.params); const body = chatSchema.safeParse(req.body)
  if (!params.success || !body.success) throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid chat message')
  res.status(201).json({ success: true, data: await createChatMessage(req.user!.id, params.data.id, body.data.text) })
}
