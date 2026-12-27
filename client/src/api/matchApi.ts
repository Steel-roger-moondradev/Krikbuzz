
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


export interface PublicAiSettings {
  aiChatModerationEnabled: boolean
  aiAskEnabled: boolean
  aiCommentaryEnabled: boolean
  aiInningsSummaryEnabled: boolean
}

export interface PublicAiSettingsResponse {
  settings: PublicAiSettings
  providers: {
    critical: { configured: boolean; features: string[] }
    optional: { configured: boolean; features: string[] }
  }
}

export async function fetchPublicAiSettings(id: string): Promise<PublicAiSettingsResponse> {
  const response = await api.get<ApiResponse<PublicAiSettingsResponse>>(
    `/matches/${id}/ai-settings`,
  )
  return response.data.data
}

export async function updatePublicAiSettings(
  id: string,
  settings: Partial<PublicAiSettings>,
): Promise<PublicAiSettings> {
  const response = await api.patch<ApiResponse<PublicAiSettings>>(
    `/matches/${id}/ai-settings`,
    settings,
  )
  return response.data.data
}
