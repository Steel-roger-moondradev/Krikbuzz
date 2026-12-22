import type { RequestHandler } from 'express'

import { ApiError } from '../../middleware/error.middleware.js'
import { login, signup } from './auth.service.js'
import { loginSchema, signupSchema } from './auth.validation.js'

export const signupController: RequestHandler = async (req, res) => {
  const result = signupSchema.safeParse(req.body)

  if (!result.success) {
    throw new ApiError(
      400,
      'VALIDATION_ERROR',
      result.error.issues.map((issue) => issue.message).join(', '),
    )
  }

  const data = await signup(result.data)

  res.status(201).json({ success: true, data })
}

export const loginController: RequestHandler = async (req, res) => {
  const result = loginSchema.safeParse(req.body)

  if (!result.success) {
    throw new ApiError(
      400,
      'VALIDATION_ERROR',
      result.error.issues.map((issue) => issue.message).join(', '),
    )
  }

  const data = await login(result.data)

  res.status(200).json({ success: true, data })
}

export const getCurrentUserController: RequestHandler = (req, res) => {
  if (!req.user) {
    throw new ApiError(401, 'UNAUTHORIZED', 'Authentication is required')
  }

  res.status(200).json({
    success: true,
    data: req.user,
  })
}