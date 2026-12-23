
export type CricketExtraType =
  | 'NONE'
  | 'WIDE'
  | 'NO_BALL'
  | 'BYE'
  | 'LEG_BYE'

export interface InningsScore {
  runs: number
  wickets: number
  legalBalls: number
}

export interface DeliveryInput {
  batterRuns: number
  extraRuns: number
  extraType: CricketExtraType
  isWicket: boolean
  wicketType?: string
  dismissedBatter?: string
}

export interface DeliveryResult {
  batterRuns: number
  extraRuns: number
  totalRuns: number
  extraType: CricketExtraType
  isLegalDelivery: boolean
  isWicket: boolean
  wicketType: string | null
  dismissedBatter: string | null
  overNumber: number
  ballInOver: number
  score: InningsScore
}
