import api from './axios'

export interface DemoControl {
  id: string
  title: string
  status: 'SCHEDULED' | 'LIVE' | 'COMPLETED' | 'ABANDONED'
  simulatorPaused: boolean
  currentInnings: number
  runs: number
  wickets: number
  legalBalls: number
  target: number | null
  simulatorLeaseExpiresAt: string | null
}

interface ApiResult<T> { success: boolean; data: T; message?: string }

export async function fetchDemoControl(): Promise<DemoControl> {
  const response = await api.get<ApiResult<DemoControl>>('/admin/demo')
  return response.data.data
}

async function control(path: string): Promise<DemoControl> {
  const response = await api.post<ApiResult<DemoControl>>(`/admin/demo/${path}`)
  return response.data.data
}

export const startDemo = () => control('start')
export const pauseDemo = () => control('pause')
export const resetDemo = () => control('reset')
