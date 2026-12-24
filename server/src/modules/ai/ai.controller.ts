import type { RequestHandler } from 'express'
import { ApiError } from '../../middleware/error.middleware.js'
import { aiMatchParamsSchema, askMatchBodySchema } from './ai.validation.js'
import { askMatch, getCommentary, getInningsSummaries } from './ai.service.js'

export const getCommentaryController: RequestHandler = async (req, res) => {
  const params = aiMatchParamsSchema.safeParse(req.params)
  if (!params.success) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid match ID')
  }
  const data = await getCommentary(params.data.id)
  res.status(200).json({ success: true, data })
}

export const askMatchController: RequestHandler = async (req, res) => {
  const params = aiMatchParamsSchema.safeParse(req.params)
  const body = askMatchBodySchema.safeParse(req.body)
  if (!params.success || !body.success) {
    throw new ApiError(
      400,
      'VALIDATION_ERROR',
      !body.success
        ? body.error.issues.map((issue) => issue.message).join(', ')
        : 'Invalid match ID',
    )
  }
  const data = await askMatch(params.data.id, body.data.question)
  res.status(200).json({ success: true, data })
}


export const getInningsSummariesController: RequestHandler = async (req, res) => {
  const params = aiMatchParamsSchema.safeParse(req.params)
  if (!params.success) throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid match ID')
  const data = await getInningsSummaries(params.data.id)
  res.status(200).json({ success: true, data })
}
