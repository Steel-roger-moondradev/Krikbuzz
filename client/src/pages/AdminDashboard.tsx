import { useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Activity, ArrowLeft, Pause, Play, RotateCcw, ShieldCheck } from 'lucide-react'
import { fetchDemoControl, pauseDemo, resetDemo, startDemo } from '../api/adminApi'
import { useAuthStore } from '../stores/authStore'

function formatOvers(balls: number) {
  return `${Math.floor(balls / 6)}.${balls % 6}`
}

export default function AdminDashboard() {
  const user = useAuthStore((state) => state.user)
  const queryClient = useQueryClient()
  const [feedback, setFeedback] = useState('')
  const [error, setError] = useState('')

  const demo = useQuery({
    queryKey: ['admin-demo'],
    queryFn: fetchDemoControl,
    refetchInterval: 2000,
  })

  const mutation = useMutation({
    mutationFn: (action: 'start' | 'pause' | 'reset') =>
      action === 'start' ? startDemo() : action === 'pause' ? pauseDemo() : resetDemo(),
    onSuccess: async (_result, action) => {
      setError('')
      setFeedback(action === 'start' ? 'Simulator started/resumed.' : action === 'pause' ? 'Simulator paused.' : 'Match reset and paused.')
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['admin-demo'] }),
        queryClient.invalidateQueries({ queryKey: ['matches'] }),
        queryClient.invalidateQueries({ queryKey: ['match', 'demo'] }),
      ])
    },
    onError: (err: unknown) => {
      const e = err as { response?: { data?: { error?: { message?: string } } } }
      setFeedback('')
      setError(e.response?.data?.error?.message ?? 'The action failed. Please retry.')
    },
  })

  if (user?.role !== 'ADMIN') return <Navigate to="/" replace />

  const match = demo.data
  const isPaused = Boolean(match?.simulatorPaused)
  const isCompleted = match?.status === 'COMPLETED'

  return (
    <main className="min-h-screen bg-slate-950 px-4 py-8 text-white sm:px-6">
      <div className="mx-auto max-w-5xl">
        <Link to="/" className="inline-flex items-center gap-2 text-sm text-emerald-400 hover:underline"><ArrowLeft size={16} /> Back to match centre</Link>
        <header className="mt-7 flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.2em] text-emerald-400"><ShieldCheck size={15} /> Admin console</p>
            <h1 className="mt-2 text-3xl font-bold">Simulator control</h1>
            <p className="mt-2 text-slate-400">Manage the demo match lifecycle. Changes are enforced by the API.</p>
          </div>
          <span className="rounded-full border border-slate-700 px-3 py-1 text-xs text-slate-300">ADMIN · {user.name}</span>
        </header>

        {demo.isLoading && <p className="mt-8 text-slate-400">Loading simulator state...</p>}
        {demo.isError && <div className="mt-8 rounded-xl border border-red-900 bg-red-950/30 p-4 text-red-300">Unable to load simulator state. Check the server and database connection.</div>}

        {match && (
          <>
            <section className="mt-8 rounded-2xl border border-slate-800 bg-slate-900 p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div><p className="text-sm text-slate-400">{match.title}</p><h2 className="mt-1 text-xl font-semibold">India vs Australia · Demo</h2></div>
                <span className={`rounded-full px-3 py-1 text-xs font-semibold ${isCompleted ? 'bg-slate-700 text-slate-200' : isPaused ? 'bg-amber-400/10 text-amber-300' : 'bg-emerald-400/10 text-emerald-300'}`}>{isCompleted ? 'COMPLETED' : isPaused ? 'PAUSED' : match.status === 'LIVE' ? 'RUNNING' : match.status}</span>
              </div>
              <div className="mt-7 grid gap-4 sm:grid-cols-4">
                <div className="rounded-xl bg-slate-950 p-4"><p className="text-xs text-slate-500">Score</p><p className="mt-2 text-3xl font-bold tabular-nums">{match.runs}/{match.wickets}</p></div>
                <div className="rounded-xl bg-slate-950 p-4"><p className="text-xs text-slate-500">Overs</p><p className="mt-2 text-3xl font-bold tabular-nums">{formatOvers(match.legalBalls)}</p></div>
                <div className="rounded-xl bg-slate-950 p-4"><p className="text-xs text-slate-500">Innings</p><p className="mt-2 text-3xl font-bold">{match.currentInnings}/2</p></div>
                <div className="rounded-xl bg-slate-950 p-4"><p className="text-xs text-slate-500">Target</p><p className="mt-2 text-3xl font-bold">{match.target ?? '—'}</p></div>
              </div>
              <p className="mt-4 flex items-center gap-2 text-xs text-slate-500"><Activity size={14} /> Auto-refreshes every 2 seconds · one delivery no faster than every 3 seconds</p>
            </section>

            <section className="mt-6 rounded-2xl border border-slate-800 bg-slate-900 p-6">
              <h2 className="text-lg font-semibold">Match controls</h2>
              <p className="mt-1 text-sm text-slate-400">Reset clears demo balls, predictions, chat, commentary and innings summaries. It leaves the match paused.</p>
              <div className="mt-5 flex flex-wrap gap-3">
                <button onClick={() => mutation.mutate('start')} disabled={mutation.isPending || (!isPaused && match.status === 'LIVE') || isCompleted} className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-5 py-3 font-semibold text-slate-950 disabled:cursor-not-allowed disabled:opacity-40"><Play size={17} /> Start / Resume</button>
                <button onClick={() => mutation.mutate('pause')} disabled={mutation.isPending || isPaused || match.status !== 'LIVE'} className="inline-flex items-center gap-2 rounded-lg border border-amber-500/50 px-5 py-3 font-semibold text-amber-300 disabled:cursor-not-allowed disabled:opacity-40"><Pause size={17} /> Pause</button>
                <button onClick={() => { if (window.confirm('Reset the demo match? All demo match activity will be permanently cleared.')) mutation.mutate('reset') }} disabled={mutation.isPending} className="inline-flex items-center gap-2 rounded-lg border border-red-500/50 px-5 py-3 font-semibold text-red-300 disabled:cursor-not-allowed disabled:opacity-40"><RotateCcw size={17} /> Reset match</button>
              </div>
              {mutation.isPending && <p className="mt-4 text-sm text-slate-400">Applying control action...</p>}
              {feedback && <p role="status" className="mt-4 text-sm text-emerald-300">{feedback}</p>}
              {error && <p role="alert" className="mt-4 text-sm text-red-300">{error}</p>}
            </section>
          </>
        )}
      </div>
    </main>
  )
}
