
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'

import { env } from '../../config/env.js'
import { prisma } from '../../config/prisma.js'
import { ApiError } from '../../middleware/error.middleware.js'
import type { LoginInput, SignupInput } from './auth.validation.js'

const SALT_ROUNDS = 12

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'P2002'
  )
}

function generateToken(userId: string, role: string): string {
  return jwt.sign(
    { role },
    env.JWT_SECRET,
    {
      subject: userId,
      expiresIn: env.JWT_EXPIRES_IN,
    },
  )
}

export async function signup(input: SignupInput) {
  const existingUser = await prisma.user.findUnique({
    where: { email: input.email },
    select: { id: true },
  })

  if (existingUser) {
    throw new ApiError(
      409,
      'EMAIL_ALREADY_EXISTS',
      'An account with this email already exists',
    )
  }

  const passwordHash = await bcrypt.hash(
    input.password,
    SALT_ROUNDS,
  )

  try {
    const user = await prisma.user.create({
      data: {
        name: input.name,
        email: input.email,
        passwordHash,
        role: 'FAN',
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
      },
    })

    const token = generateToken(user.id, user.role)

    return { token, user }
  } catch (error) {
    // Handles concurrent signup requests for the same email.
    if (isUniqueConstraintError(error)) {
      throw new ApiError(
        409,
        'EMAIL_ALREADY_EXISTS',
        'An account with this email already exists',
      )
    }

    throw error
  }
}

export async function login(input: LoginInput) {
  const user = await prisma.user.findUnique({
    where: { email: input.email },
  })

  if (!user) {
    throw new ApiError(
      401,
      'INVALID_CREDENTIALS',
      'Invalid email or password',
    )
  }

  const passwordMatches = await bcrypt.compare(
    input.password,
    user.passwordHash,
  )

  if (!passwordMatches) {
    throw new ApiError(
      401,
      'INVALID_CREDENTIALS',
      'Invalid email or password',
    )
  }

  const token = generateToken(user.id, user.role)

  return {
    token,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
    },
  }
}
