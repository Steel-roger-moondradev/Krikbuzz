import api from './axios'

export interface DemoControl {
  id: string; title: string; status: 'SCHEDULED' | 'LIVE' | 'COMPLETED' | 'ABANDONED'
  simulatorPaused: boolean; currentInnings: number; runs: number; wickets: number; legalBalls: number
  target: number | null; simulatorLeaseExpiresAt: string | null
  aiChatModerationEnabled: boolean; aiAskEnabled: boolean; aiCommentaryEnabled: boolean; aiInningsSummaryEnabled: boolean
}
interface ApiResult<T> { success: boolean; data: T; message?: string }
export interface AiSettings { aiChatModerationEnabled: boolean; aiAskEnabled: boolean; aiCommentaryEnabled: boolean; aiInningsSummaryEnabled: boolean }
export interface AiSettingsResponse { settings: AiSettings; providers: { critical: { configured: boolean; features: string[] }; optional: { configured: boolean; features: string[] } } }
export async function fetchDemoControl(): Promise<DemoControl> { const r = await api.get<ApiResult<DemoControl>>('/admin/demo'); return r.data.data }
async function control(path: string): Promise<DemoControl> { const r = await api.post<ApiResult<DemoControl>>(`/admin/demo/${path}`); return r.data.data }
export const startDemo = () => control('start')
export const pauseDemo = () => control('pause')
export const resetDemo = () => control('reset')
export async function fetchAiSettings(): Promise<AiSettingsResponse> { const r = await api.get<ApiResult<AiSettingsResponse>>('/admin/demo/ai-settings'); return r.data.data }
export async function updateAiSettings(settings: Partial<AiSettings>): Promise<AiSettings> { const r = await api.patch<ApiResult<AiSettings>>('/admin/demo/ai-settings', settings); return r.data.data }
