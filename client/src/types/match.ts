
export type MatchStatus =
  | 'SCHEDULED'
  | 'LIVE'
  | 'COMPLETED'
  | 'ABANDONED'

export interface Match {
  id: string
  title: string
  teamA: string
  teamB: string
  teamAShort: string
  teamBShort: string
  venue: string | null
  status: MatchStatus
  simulatorPaused?: boolean
  aiChatModerationEnabled: boolean
  aiAskEnabled: boolean
  aiCommentaryEnabled: boolean
  aiInningsSummaryEnabled: boolean
  startTime: string
  currentInnings: number
  runs: number
  wickets: number
  legalBalls: number
  target: number | null
}

export interface ApiResponse<T> {
  success: boolean
  data: T
}
