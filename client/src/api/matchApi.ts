
import api from './axios'
import type { ApiResponse, Match } from '../types/match'

export async function fetchMatches(): Promise<Match[]> {
  const response = await api.get<ApiResponse<Match[]>>('/matches')

  return response.data.data
}

export async function fetchMatchById(id: string): Promise<Match> {
  const response = await api.get<ApiResponse<Match>>(`/matches/${id}`)

  return response.data.data
}
