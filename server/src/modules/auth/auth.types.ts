export type UserRole = 'FAN' | 'ADMIN'

export interface AuthenticatedUser {
  id: string
  role: UserRole
}