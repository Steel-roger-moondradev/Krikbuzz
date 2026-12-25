import type { ErrorRequestHandler, RequestHandler } from 'express'

export class ApiError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(
    new ApiError(
      404,
      'NOT_FOUND',
      `Route ${req.method} ${req.originalUrl} not found`,
    ),
  )
}

export const errorHandler: ErrorRequestHandler = (
  error,
  req,
  res,
  _next,
) => {
  if (error instanceof ApiError) {
    res.status(error.statusCode).json({
      success: false,
      error: {
        code: error.code,
        message: error.message,
      },
    })
    return
  }

  console.error('[HTTP Error]', {
    method: req.method,
    path: req.originalUrl,
    name: error instanceof Error ? error.name : 'UnknownError',
    message: error instanceof Error ? error.message : String(error),
    code:
      typeof error === 'object' && error !== null && 'code' in error
        ? error.code
        : undefined,
    stack: error instanceof Error ? error.stack : undefined,
  })

  res.status(500).json({
    success: false,
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected error occurred',
    },
  })
}