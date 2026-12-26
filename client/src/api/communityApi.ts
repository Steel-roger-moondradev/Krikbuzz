import api from './axios'
export type PredictionBucket = '0-5' | '6-10' | '11+'
export interface LeaderboardEntry { rank: number; userId: string; name: string; points: number; predictions: number }
export interface ChatMessage { id: string; userId: string; userName: string; text: string; createdAt: string }
export async function submitPrediction(matchId: string, input: { innings: number; over: number; bucket: PredictionBucket }) { const { data } = await api.post(`/matches/${matchId}/predictions`, input); return data.data }
export async function fetchLeaderboard(matchId: string): Promise<LeaderboardEntry[]> { const { data } = await api.get(`/matches/${matchId}/leaderboard`); return data.data }
export async function fetchChat(matchId: string): Promise<ChatMessage[]> { const { data } = await api.get(`/matches/${matchId}/chat`); return data.data }
export async function sendChat(matchId: string, text: string): Promise<ChatMessage> { const { data } = await api.post(`/matches/${matchId}/chat`, { text }); return data.data }
