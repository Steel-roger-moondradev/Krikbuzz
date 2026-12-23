
import type { RequestHandler } from 'express'

import { ApiError } from '../../middleware/error.middleware.js'
import {
  ballHistoryQuerySchema,
  matchListQuerySchema,
  matchParamsSchema,
} from './match.validation.js'
import {
  getBallHistory,
  getMatchById,
  getMatches,
} from './match.service.js'

export const getMatchesController: RequestHandler = async (req, res) => {
  const result = matchListQuerySchema.safeParse(req.query)

  if (!result.success) {
    throw new ApiError(
      400,
      'VALIDATION_ERROR',
      result.error.issues.map((issue) => issue.message).join(', '),
    )
  }

  const matches = await getMatches(
    result.data.status,
    result.data.limit,
  )

  res.status(200).json({
    success: true,
    data: matches,
  })
}

export const getMatchController: RequestHandler = async (req, res) => {
  const result = matchParamsSchema.safeParse(req.params)

  if (!result.success) {
    throw new ApiError(
      400,
      'VALIDATION_ERROR',
      'Invalid match ID',
    )
  }

  const match = await getMatchById(result.data.id)

  res.status(200).json({
    success: true,
    data: match,
  })
}

export const getBallHistoryController: RequestHandler = async (
  req,
  res,
) => {
  const params = matchParamsSchema.safeParse(req.params)
  const query = ballHistoryQuerySchema.safeParse(req.query)

  if (!params.success || !query.success) {
    throw new ApiError(
      400,
      'VALIDATION_ERROR',
      'Invalid match ID or ball history query parameters',
    )
  }

  const data = await getBallHistory(
    params.data.id,
    query.data.since,
    query.data.limit,
  )

  res.status(200).json({
    success: true,
    data,
  })
}
