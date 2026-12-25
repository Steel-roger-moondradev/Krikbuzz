import api from './axios'

export interface CommentaryItem {
  id: string
  content: string
  model: string | null
  createdAt: string
  ball: {
    id: string
    seq: number
    innings: number
    overNumber: number
    totalRuns: number
    isWicket: boolean
    striker: string
    bowler: string
  } | null
}

interface ApiResponse<T> {
  success: boolean
  data: T
}

export async function fetchCommentary(matchId: string): Promise<CommentaryItem[]> {
  const response = await api.get<ApiResponse<CommentaryItem[]>>(
    `/matches/${matchId}/commentary`,
  )
  return response.data.data
}

export async function askMatch(matchId: string, question: string): Promise<{ answer: string; model: string; supported?: boolean; intent?: string }> {
  const response = await api.post<ApiResponse<{ answer: string; model: string; supported?: boolean; intent?: string }>>(
    `/matches/${matchId}/ask`,
    { question },
  )
  return response.data.data
}

export interface InningsSummary {
  id: string
  innings: number
  highlights: string[]
  model: string | null
  createdAt: string
}

export async function fetchInningsSummaries(matchId: string): Promise<InningsSummary[]> {
  const response = await api.get<ApiResponse<InningsSummary[]>>(`/matches/${matchId}/summary`)
  return response.data.data
}
