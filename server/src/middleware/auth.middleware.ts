import type { RequestHandler } from 'express'
import jwt, { type JwtPayload } from 'jsonwebtoken'

import { env } from '../config/env.js'
import { prisma } from '../config/prisma.js'
import { ApiError } from './error.middleware.js'
import type { UserRole } from '../modules/auth/auth.types.js'

export const authenticate: RequestHandler = async (req, _res, next) => {
  const authorization = req.headers.authorization

  if (!authorization?.startsWith('Bearer ')) {
    throw new ApiError(
      401,
      'UNAUTHORIZED',
      'Authentication token is required',
    )
  }

  const token = authorization.slice(7).trim()

  if (!token) {
    throw new ApiError(
      401,
      'UNAUTHORIZED',
      'Authentication token is required',
    )
  }

  let decoded: string | JwtPayload

  try {
    decoded = jwt.verify(token, env.JWT_SECRET)
  } catch {
    throw new ApiError(
      401,
      'INVALID_TOKEN',
      'Authentication token is invalid or expired',
    )
  }

  if (typeof decoded === 'string' || typeof decoded.sub !== 'string') {
    throw new ApiError(
      401,
      'INVALID_TOKEN',
      'Authentication token payload is invalid',
    )
  }

  const user = await prisma.user.findUnique({
    where: { id: decoded.sub },
    select: {
      id: true,
      role: true,
    },
  })

  if (!user) {
    throw new ApiError(
      401,
      'UNAUTHORIZED',
      'User account no longer exists',
    )
  }

  req.user = {
    id: user.id,
    role: user.role as UserRole,
  }

  next()
}

export function authorize(...allowedRoles: UserRole[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.user) {
      throw new ApiError(
        401,
        'UNAUTHORIZED',
        'Authentication is required',
      )
    }

    if (!allowedRoles.includes(req.user.role)) {
      throw new ApiError(
        403,
        'FORBIDDEN',
        'You do not have permission to access this resource',
      )
    }

    next()
  }
}