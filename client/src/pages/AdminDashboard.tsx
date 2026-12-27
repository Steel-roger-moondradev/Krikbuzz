import { useState } from 'react'
import type { ReactNode } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Activity, ArrowLeft, Pause, Play, RotateCcw, ShieldCheck, Sparkles, HelpCircle, Radio, Trophy } from 'lucide-react'
import { fetchDemoControl, pauseDemo, resetDemo, startDemo, fetchAiSettings, updateAiSettings, type AiSettings } from '../api/adminApi'
import { useAuthStore } from '../stores/authStore'

function formatOvers(balls: number) {
  return `${Math.floor(balls / 6)}.${balls % 6}`
}

type AiToggleProps = { title: string; description: string; why: string; enabled: boolean; disabled: boolean; configured: boolean; account: string; icon: ReactNode; onToggle: () => void }
function AiToggle({ title, description, why, enabled, disabled, configured, account, icon, onToggle }: AiToggleProps) {
  return <article className="rounded-xl border border-slate-700 bg-slate-950/70 p-4">
    <div className="flex items-start justify-between gap-3">
      <div className="flex items-center gap-2">{icon}<h3 className="font-semibold">{title}</h3></div>
      <button type="button" role="switch" aria-checked={enabled} aria-label={`${title} ${enabled ? 'on' : 'off'}`} disabled={disabled} onClick={onToggle} className={`relative inline-flex h-7 w-14 shrink-0 items-center rounded-full border transition disabled:opacity-50 ${enabled ? 'border-emerald-400 bg-emerald-500/20' : 'border-slate-600 bg-slate-800'}`}><span className={`h-5 w-5 rounded-full transition-transform ${enabled ? 'translate-x-7 bg-emerald-400' : 'translate-x-1 bg-slate-400'}`} /></button>
    </div>
    <p className="mt-2 text-sm leading-5 text-slate-300">{description}</p>
    <p className="mt-2 text-xs leading-5 text-slate-500"><strong className="text-slate-400">Why:</strong> {why}</p>
    <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px]">
      <span className="rounded-full bg-slate-800 px-2 py-1 text-slate-300">{account}</span>
      <span className={`rounded-full px-2 py-1 ${enabled ? 'bg-emerald-400/10 text-emerald-300' : 'bg-slate-800 text-slate-400'}`}>{enabled ? 'ON' : 'OFF'}</span>
      <span className={`rounded-full px-2 py-1 ${configured ? 'bg-emerald-400/10 text-emerald-300' : 'bg-amber-400/10 text-amber-300'}`}>{configured ? 'Key configured' : 'Key missing · fallback'}</span>
    </div>
  </article>
}

export default function AdminDashboard() {
  const user = useAuthStore((state) => state.user)
  const queryClient = useQueryClient()
  const [feedback, setFeedback] = useState('')
  const [error, setError] = useState('')

  const aiSettings = useQuery({ queryKey: ['admin-ai-settings'], queryFn: fetchAiSettings, refetchInterval: 5000 })

  const aiMutation = useMutation({
    mutationFn: (settings: Partial<AiSettings>) => updateAiSettings(settings),
    onSuccess: async () => {
      setError('')
      setFeedback('AI feature setting updated. The change applies to new requests and queued jobs when they are processed.')
      await Promise.all([queryClient.invalidateQueries({ queryKey: ['admin-ai-settings'] }), queryClient.invalidateQueries({ queryKey: ['admin-demo'] }), queryClient.invalidateQueries({ queryKey: ['match', 'demo'] })])
    },
    onError: (err: unknown) => {
      const e = err as { response?: { data?: { error?: { message?: string } } } }
      setError(e.response?.data?.error?.message ?? 'Unable to update AI setting.')
    },
  })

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
            <p className="mt-2 text-slate-400">Manage the demo match lifecycle. Changes are enforced by the API. Fans can also use the public AI controls on the Match Centre.</p>
          </div>
          <span className="rounded-full border border-slate-700 px-3 py-1 text-xs text-slate-300">ADMIN · {user.name}</span>
        </header>

        <section className="mt-7 rounded-2xl border border-violet-700/50 bg-violet-950/30 p-5 sm:p-6">
          <div className="flex items-center gap-2"><Sparkles className="text-violet-300" size={20} /><h2 className="text-xl font-bold">AI controls — what each switch does and why</h2></div>
          <p className="mt-2 max-w-4xl text-sm leading-6 text-slate-300">Krikbuzz uses two independent Groq accounts so optional ball-by-ball generation cannot consume the quota reserved for chat safety and Ask Match. These are shared demo-match settings: fans can change the same four switches from the public Match Centre, and this admin panel mirrors those settings. Turning a feature OFF prevents new Groq requests for that feature; the match simulator, scoring, predictions and WebSocket feed continue normally. If a provider is rate-limited or unavailable, features with a local fallback continue with clearly labelled deterministic output.</p>
          <div className="mt-4 grid gap-3 lg:grid-cols-2">
            <div className="rounded-xl border border-emerald-800/70 bg-slate-950/70 p-4">
              <p className="text-xs font-bold uppercase tracking-wider text-emerald-300">Groq account 1 · critical quota</p>
              <p className="mt-1 text-sm text-slate-400">Reserved for chat moderation and Ask Match. These features share this account's quota with each other, but not with commentary or summaries.</p>
            </div>
            <div className="rounded-xl border border-sky-800/70 bg-slate-950/70 p-4">
              <p className="text-xs font-bold uppercase tracking-wider text-sky-300">Groq account 2 · optional quota</p>
              <p className="mt-1 text-sm text-slate-400">Used for ball commentary and innings summaries. Disabling either reduces optional usage without affecting chat moderation or Ask Match.</p>
            </div>
          </div>
          {aiSettings.isLoading ? <p className="mt-4 text-sm text-slate-400">Loading AI configuration...</p> : aiSettings.isError ? <p role="alert" className="mt-4 text-sm text-red-300">Could not load AI configuration. Check the API and refresh.</p> : aiSettings.data && (
            <>
              <div className="mt-4 grid gap-3 md:grid-cols-2">
                <AiToggle title="Chat moderation" description="Checks every submitted chat message for abuse, harassment, threats and unsafe content. We keep this ON to protect the public chat. If Groq moderation is unavailable or rate-limited, a conservative local rule-based filter checks obvious abuse and personal information so chat remains available. This fallback is less context-aware than the LLM." why="Protects fans and preserves the required moderation behavior." enabled={aiSettings.data.settings.aiChatModerationEnabled} disabled={aiMutation.isPending} configured={aiSettings.data.providers.critical.configured} account="Account 1 · Critical" icon={<ShieldCheck size={18} />} onToggle={() => aiMutation.mutate({ aiChatModerationEnabled: !aiSettings.data!.settings.aiChatModerationEnabled })} />
                <AiToggle title="Ask Match" description="Uses stored match facts to answer supported questions. The LLM may phrase the answer, but it cannot supply missing scores; rule-based answers/refusals remain available if Groq is unavailable." why="Keeps Q&A useful while preventing invented statistics." enabled={aiSettings.data.settings.aiAskEnabled} disabled={aiMutation.isPending} configured={aiSettings.data.providers.critical.configured} account="Account 1 · Critical" icon={<HelpCircle size={18} />} onToggle={() => aiMutation.mutate({ aiAskEnabled: !aiSettings.data!.settings.aiAskEnabled })} />
                <AiToggle title="Ball commentary" description="Requests one short LLM commentary line for each delivery when enabled and quota is available. If disabled, rate-limited or unavailable, deterministic commentary is still generated from the delivery record so every ball has a line." why="This is the highest-frequency feature, so it is separated to protect critical AI quota." enabled={aiSettings.data.settings.aiCommentaryEnabled} disabled={aiMutation.isPending} configured={aiSettings.data.providers.optional.configured} account="Account 2 · Optional" icon={<Radio size={18} />} onToggle={() => aiMutation.mutate({ aiCommentaryEnabled: !aiSettings.data!.settings.aiCommentaryEnabled })} />
                <AiToggle title="Innings summary" description="Requests exactly three LLM highlights when an innings ends. If disabled or the provider is unavailable, the system still creates three statistical highlights locally." why="Summaries are event-triggered, not needed for every ball, so you can save quota until an innings finishes." enabled={aiSettings.data.settings.aiInningsSummaryEnabled} disabled={aiMutation.isPending} configured={aiSettings.data.providers.optional.configured} account="Account 2 · Optional" icon={<Trophy size={18} />} onToggle={() => aiMutation.mutate({ aiInningsSummaryEnabled: !aiSettings.data!.settings.aiInningsSummaryEnabled })} />
              </div>
              <div className="mt-4 flex flex-wrap gap-3 text-xs">
                <span className={`rounded-full px-3 py-1 ${aiSettings.data.providers.critical.configured ? 'bg-emerald-400/10 text-emerald-300' : 'bg-amber-400/10 text-amber-300'}`}>Account 1 key: {aiSettings.data.providers.critical.configured ? 'configured' : 'not configured'}</span>
                <span className={`rounded-full px-3 py-1 ${aiSettings.data.providers.optional.configured ? 'bg-emerald-400/10 text-emerald-300' : 'bg-amber-400/10 text-amber-300'}`}>Account 2 key: {aiSettings.data.providers.optional.configured ? 'configured' : 'not configured'}</span>
              </div>
            </>
          )}
          {aiMutation.isPending && <p className="mt-3 text-sm text-slate-400">Saving AI setting...</p>}
          {error && <p role="alert" className="mt-3 text-sm text-red-300">{error}</p>}
          {feedback && <p role="status" className="mt-3 text-sm text-emerald-300">{feedback}</p>}
        </section>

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
