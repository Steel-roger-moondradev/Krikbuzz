
import api from './axios'
import type { AuthResponse } from '../types/auth'

interface SignupInput {
  name: string
  email: string
  password: string
}

interface LoginInput {
  email: string
  password: string
}

export async function signupUser(
  input: SignupInput,
): Promise<AuthResponse> {
  const response = await api.post<AuthResponse>(
    '/auth/signup',
    input,
  )

  return response.data
}

export async function loginUser(
  input: LoginInput,
): Promise<AuthResponse> {
  const response = await api.post<AuthResponse>(
    '/auth/login',
    input,
  )

  return response.data
}
