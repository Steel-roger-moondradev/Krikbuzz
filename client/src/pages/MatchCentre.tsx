
import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Radio, Wifi, Send, Trophy, Target } from 'lucide-react'
import { fetchMatchById } from '../api/matchApi'
import { askMatch, fetchCommentary, fetchInningsSummaries } from '../api/aiApi'
import {
  fetchChat,
  fetchLeaderboard,
  sendChat,
  submitPrediction,
  type ChatMessage,
  type PredictionBucket,
} from '../api/communityApi'
import { useAuthStore } from '../stores/authStore'
import type { Match } from '../types/match'

interface Ball {
  id: string
  seq: number
  innings: number
  overNumber: number
  battingTeam: string
  striker: string
  nonStriker: string
  bowler: string
  batterRuns: number
  extraRuns: number
  totalRuns: number
  extraType: string
  isLegalDelivery: boolean
  isWicket: boolean
  wicketType: string | null
  dismissedBatter: string | null
  createdAt: string
}

interface SocketMessage {
  type: 'snapshot' | 'ball' | 'ready' | 'chat' | 'commentary' | 'summary'
  match?: Match
  matchId?: string
  since?: number
  seq?: number
  ball?: Ball
  message?: ChatMessage
  commentary?: {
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
  innings?: number
  highlights?: string[]
}

type ConnectionState = 'connecting' | 'connected' | 'reconnecting'

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000/api'
const WS_URL =
  import.meta.env.VITE_WS_URL ||
  API_URL.replace(/^http/, 'ws').replace(/\/api\/?$/, '')

const buckets: { value: PredictionBucket; label: string }[] = [
  { value: 'RUNS_0_5', label: '0–5 runs' },
  { value: 'RUNS_6_10', label: '6–10 runs' },
  { value: 'RUNS_11_15', label: '11–15 runs' },
  { value: 'RUNS_16_PLUS', label: '16+ runs' },
]

function formatOvers(legalBalls: number) {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`
}

function nextPredictionOver(legalBalls: number) {
  const completedOvers = Math.floor(legalBalls / 6)
  return completedOvers + (legalBalls % 6 === 0 ? 1 : 2)
}

function deliveryLabel(ball: Ball) {
  if (ball.isWicket) return 'W'
  if (ball.extraType === 'WIDE') return `${ball.totalRuns}wd`
  if (ball.extraType === 'NO_BALL') return `${ball.totalRuns}nb`
  if (ball.extraType === 'BYE') return `${ball.totalRuns}b`
  if (ball.extraType === 'LEG_BYE') return `${ball.totalRuns}lb`
  return String(ball.totalRuns)
}

function estimateChaseProbability(match: Match): number | null {
  if (match.target === null || match.currentInnings !== 2) return null

  const ballsLeft = Math.max(0, 120 - match.legalBalls)
  const runsNeeded = Math.max(0, match.target - match.runs)

  if (runsNeeded === 0) return 100
  if (ballsLeft === 0 || match.wickets >= 10) return 0

  const requiredRate = (runsNeeded * 6) / ballsLeft
  const currentRate =
    match.legalBalls > 0 ? (match.runs * 6) / match.legalBalls : 0

  const z =
    (currentRate - requiredRate) * 0.72 -
    match.wickets * 0.2 +
    (ballsLeft / 120) * 0.15

  return Math.max(1, Math.min(99, Math.round(100 / (1 + Math.exp(-z)))))
}

function MatchCentre() {
  const { matchId = '' } = useParams<{ matchId: string }>()
  const queryClient = useQueryClient()
  const user = useAuthStore((state) => state.user)

  const [balls, setBalls] = useState<Ball[]>([])
  const [connection, setConnection] = useState<ConnectionState>('connecting')
  const [chatText, setChatText] = useState('')
  const [chatError, setChatError] = useState('')
  const [predictionSubmitted, setPredictionSubmitted] = useState(false)
  const [liveMessages, setLiveMessages] = useState<ChatMessage[]>([])
  const [question, setQuestion] = useState('')
  const [aiAnswer, setAiAnswer] = useState('')
  const [aiSupported, setAiSupported] = useState(true)

  const lastSeq = useRef(0)

  const matchQuery = useQuery({
    queryKey: ['match', matchId],
    queryFn: () => fetchMatchById(matchId),
    enabled: Boolean(matchId),
  })

  const leaderboardQuery = useQuery({
    queryKey: ['leaderboard', matchId],
    queryFn: () => fetchLeaderboard(matchId),
    enabled: Boolean(matchId),
    refetchInterval: 10_000,
  })

  const chatQuery = useQuery({
    queryKey: ['chat', matchId],
    queryFn: () => fetchChat(matchId),
    enabled: Boolean(matchId),
  })

  const commentaryQuery = useQuery({
    queryKey: ['commentary', matchId],
    queryFn: () => fetchCommentary(matchId),
    enabled: Boolean(matchId),
    refetchInterval: 5_000,
  })

  const summaryQuery = useQuery({
    queryKey: ['innings-summaries', matchId],
    queryFn: () => fetchInningsSummaries(matchId),
    enabled: Boolean(matchId),
    refetchInterval: 10_000,
  })

  const askMutation = useMutation({
    mutationFn: (text: string) => askMatch(matchId, text),
    onSuccess: (result) => {
      setAiAnswer(result.answer)
      setAiSupported(result.supported !== false)
      setQuestion('')
    },
  })

  const predictionMutation = useMutation({
    mutationFn: (bucket: PredictionBucket) =>
      submitPrediction(matchId, {
        innings: matchQuery.data!.currentInnings,
        over: nextPredictionOver(matchQuery.data!.legalBalls),
        bucket,
      }),
    onSuccess: () => setPredictionSubmitted(true),
  })

  const chatMutation = useMutation({
    mutationFn: (text: string) => sendChat(matchId, text),
    onSuccess: (message) => {
      setLiveMessages((old) =>
        [...old.filter((item) => item.id !== message.id), message].slice(-50),
      )
      setChatText('')
      setChatError('')
      void queryClient.invalidateQueries({ queryKey: ['chat', matchId] })
    },
    onError: (error: unknown) => {
      const e = error as {
        response?: { data?: { error?: { message?: string } } }
      }
      setChatError(
        e.response?.data?.error?.message ?? 'Unable to send message',
      )
    },
  })

  useEffect(() => {
    lastSeq.current = 0
    setBalls([])
    setLiveMessages([])
    setPredictionSubmitted(false)
    setAiAnswer('')
    setAiSupported(true)
    setQuestion('')
  }, [matchId])

  useEffect(() => {
    setPredictionSubmitted(false)
  }, [
    matchId,
    matchQuery.data?.currentInnings,
    nextPredictionOver(matchQuery.data?.legalBalls ?? 0),
  ])

  // WebSocket lifecycle: connect, replay, reconnect and recover missed events.
  useEffect(() => {
    if (!matchId) return

    let disposed = false
    let socket: WebSocket | null = null
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    let handshakeTimer: ReturnType<typeof setTimeout> | undefined
    let retryDelay = 1000

    const clearRetryTimer = () => {
      if (retryTimer) {
        clearTimeout(retryTimer)
        retryTimer = undefined
      }
    }

    const clearHandshakeTimer = () => {
      if (handshakeTimer) {
        clearTimeout(handshakeTimer)
        handshakeTimer = undefined
      }
    }

    const scheduleReconnect = () => {
      if (disposed || !navigator.onLine) {
        setConnection('reconnecting')
        return
      }

      clearRetryTimer()

      retryTimer = setTimeout(() => {
        retryTimer = undefined
        connect()
      }, retryDelay)

      retryDelay = Math.min(retryDelay * 2, 10_000)
    }

    const connect = () => {
      if (disposed) return

      if (!navigator.onLine) {
        setConnection('reconnecting')
        return
      }

      if (
        socket &&
        (socket.readyState === WebSocket.CONNECTING ||
          socket.readyState === WebSocket.OPEN)
      ) {
        return
      }

      setConnection(lastSeq.current > 0 ? 'reconnecting' : 'connecting')

      const currentSocket = new WebSocket(
        `${WS_URL}/ws?matchId=${encodeURIComponent(matchId)}&since=${lastSeq.current}`,
      )

      socket = currentSocket

      // Require the server to finish replay and send "ready".
      handshakeTimer = setTimeout(() => {
        if (
          currentSocket.readyState === WebSocket.CONNECTING ||
          currentSocket.readyState === WebSocket.OPEN
        ) {
          currentSocket.close(4002, 'Connection or replay timed out')
        }
      }, 15_000)

      currentSocket.onopen = () => {
        if (disposed) {
          currentSocket.close()
          return
        }

        // Wait for "ready"; open alone does not mean replay is complete.
        setConnection(lastSeq.current > 0 ? 'reconnecting' : 'connecting')
      }

      currentSocket.onmessage = (message) => {
        if (disposed || socket !== currentSocket) return

        let event: SocketMessage

        try {
          event = JSON.parse(String(message.data)) as SocketMessage
        } catch {
          return
        }

        if (event.type === 'snapshot') {
          void queryClient.invalidateQueries({
            queryKey: ['match', matchId],
          })
          return
        }

        if (event.type === 'ready') {
          clearHandshakeTimer()

          // A server cursor ahead of our applied cursor means events were
          // skipped. Reconnect from our last applied sequence.
          if (
            typeof event.since === 'number' &&
            event.since !== lastSeq.current
          ) {
            currentSocket.close(4001, 'Replay sequence mismatch')
            return
          }

          retryDelay = 1000
          setConnection('connected')
          return
        }

        if (event.type === 'chat' && event.message) {
          setLiveMessages((old) =>
            [
              ...old.filter((item) => item.id !== event.message!.id),
              event.message!,
            ].slice(-50),
          )
          return
        }

        if (event.type === 'commentary' && event.commentary) {
          queryClient.setQueryData(
            ['commentary', matchId],
            (old: Array<{ id: string }> | undefined) =>
              [
                ...(old ?? []).filter(
                  (item) => item.id !== event.commentary!.id,
                ),
                event.commentary!,
              ].slice(-30),
          )
          return
        }

        if (event.type === 'summary') {
          void queryClient.invalidateQueries({
            queryKey: ['innings-summaries', matchId],
          })
          return
        }

        if (
          event.type === 'ball' &&
          event.ball &&
          typeof event.seq === 'number'
        ) {
          if (event.seq <= lastSeq.current) return

          // Do not advance the cursor when a sequence is missing.
          if (event.seq !== lastSeq.current + 1) {
            currentSocket.close(4001, 'Sequence gap; replay required')
            return
          }

          lastSeq.current = event.seq

          setBalls((old) =>
            [
              ...old.filter((ball) => ball.seq !== event.seq),
              event.ball!,
            ].slice(-60),
          )

          void queryClient.invalidateQueries({
            queryKey: ['match', matchId],
          })
          void queryClient.invalidateQueries({
            queryKey: ['leaderboard', matchId],
          })
          void queryClient.invalidateQueries({
            queryKey: ['commentary', matchId],
          })
        }
      }

      currentSocket.onerror = () => {
        currentSocket.close()
      }

      currentSocket.onclose = () => {
        clearHandshakeTimer()

        if (disposed || socket !== currentSocket) return

        setConnection('reconnecting')
        scheduleReconnect()
      }
    }

    const handleOffline = () => {
      setConnection('reconnecting')
      clearRetryTimer()

      if (socket) {
        socket.close(4003, 'Browser went offline')
      }
    }

    const handleOnline = () => {
      if (disposed) return

      clearRetryTimer()

      if (
        !socket ||
        socket.readyState === WebSocket.CLOSED ||
        socket.readyState === WebSocket.CLOSING
      ) {
        retryDelay = 1000
        connect()
      }
    }

    window.addEventListener('offline', handleOffline)
    window.addEventListener('online', handleOnline)

    connect()

    return () => {
      disposed = true

      window.removeEventListener('offline', handleOffline)
      window.removeEventListener('online', handleOnline)

      clearRetryTimer()
      clearHandshakeTimer()

      socket?.close(1000, 'Match page unmounted')
    }
  }, [matchId, queryClient])

  const match = matchQuery.data
  const recentBalls = balls.slice(-12).reverse()

  const messages = [
    ...(chatQuery.data ?? []),
    ...liveMessages,
  ]
    .filter(
      (item, index, all) =>
        all.findIndex((x) => x.id === item.id) === index,
    )
    .slice(-50)

  const predictionOver = match ? nextPredictionOver(match.legalBalls) : 1

  const predictionOpen = Boolean(
    match &&
      !predictionSubmitted &&
      match.status === 'LIVE' &&
      !balls.some(
        (ball) =>
          ball.innings === match.currentInnings &&
          ball.overNumber === predictionOver,
      ),
  )

  const onSendChat = (event: FormEvent) => {
    event.preventDefault()
    if (chatText.trim()) chatMutation.mutate(chatText.trim())
  }

  const onAskMatch = (event: FormEvent) => {
    event.preventDefault()

    if (question.trim().length >= 3) {
      setAiAnswer('')
      askMutation.mutate(question.trim())
    }
  }

  return (
    <main className="min-h-screen bg-slate-950 px-4 py-6 text-white sm:px-6">
      <div className="mx-auto max-w-6xl">
        <Link
          to="/"
          className="inline-flex items-center gap-2 text-sm text-emerald-400 hover:underline"
        >
          <ArrowLeft size={16} /> Back to Dashboard
        </Link>

        {matchQuery.isLoading && (
          <section
            className="mt-8 rounded-2xl border border-slate-800 bg-slate-900 p-8 text-slate-300"
            role="status"
          >
            Loading match...
          </section>
        )}

        {matchQuery.isError && (
          <section className="mt-8 rounded-2xl border border-red-900 bg-slate-900 p-8">
            <h1 className="text-xl font-semibold">Unable to load match</h1>
            <p className="mt-2 text-sm text-slate-400">
              Check the API connection and try again.
            </p>
            <button
              onClick={() => void matchQuery.refetch()}
              className="mt-4 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950"
            >
              Retry
            </button>
          </section>
        )}

        {match && (
          <>
            <header className="mt-6 flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.2em] text-emerald-400">
                  Match Centre
                </p>
                <h1 className="mt-2 text-2xl font-bold sm:text-3xl">
                  {match.title}
                </h1>
                <p className="mt-1 text-sm text-slate-400">
                  {match.venue || 'Venue not announced'}
                </p>
              </div>

              <div className="flex items-center gap-2 rounded-full border border-slate-700 bg-slate-900 px-3 py-2 text-xs">
                {connection === 'connected' ? (
                  <Wifi size={14} className="text-emerald-400" />
                ) : (
                  <Radio size={14} className="text-amber-400" />
                )}
                <span className="capitalize text-slate-300">
                  {connection}
                </span>
              </div>
            </header>

            <section className="mt-6 rounded-2xl border border-slate-800 bg-slate-900 p-5 sm:p-7">
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs font-semibold uppercase tracking-widest text-slate-400">
                  {match.status}
                </span>
                <span className="text-xs text-slate-500">
                  Innings {match.currentInnings}
                </span>
              </div>

              <div className="mt-5 grid grid-cols-2 gap-4">
                <div>
                  <p className="text-sm text-slate-400">
                    {match.currentInnings === 1 ? match.teamA : match.teamB}
                  </p>
                  <p className="mt-1 text-4xl font-bold tabular-nums sm:text-5xl">
                    {match.runs}/{match.wickets}
                  </p>
                  <p className="mt-2 text-sm text-slate-400">
                    {formatOvers(match.legalBalls)} overs
                  </p>
                </div>

                <div className="text-right">
                  <p className="text-sm text-slate-400">Opponent</p>
                  <p className="mt-2 text-lg font-semibold">
                    {match.currentInnings === 1 ? match.teamB : match.teamA}
                  </p>
                  {match.target !== null && (
                    <p className="mt-2 text-sm text-amber-300">
                      Target: {match.target}
                    </p>
                  )}
                </div>
              </div>

              {match.status === 'COMPLETED' && (
                <p className="mt-5 border-t border-slate-800 pt-4 text-sm font-semibold text-emerald-400">
                  Match completed
                </p>
              )}
            </section>

            {estimateChaseProbability(match) !== null && (
              <section className="mt-5 rounded-2xl border border-indigo-900/60 bg-indigo-950/30 p-4">
                <div className="flex items-center justify-between gap-3">
                  <h2 className="font-semibold">Chase win probability</h2>
                  <span className="text-2xl font-bold tabular-nums text-indigo-200">
                    {estimateChaseProbability(match)}%
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-400">
                  Heuristic estimate from runs required, balls remaining and
                  wickets lost; not a betting or official probability model.
                </p>
              </section>
            )}

            <div className="mt-6 grid gap-6 lg:grid-cols-[1.1fr_0.9fr]">
              <div className="space-y-6">
                <section className="rounded-2xl border border-slate-800 bg-slate-900 p-5">
                  <div className="flex items-center gap-2">
                    <Target className="text-emerald-400" size={19} />
                    <h2 className="font-semibold">Over prediction</h2>
                  </div>
                  <p className="mt-2 text-sm text-slate-400">
                    Predict total runs in over {predictionOver}. Predictions
                    close when its first delivery begins. Correct predictions
                    earn 10 points.
                  </p>

                  {!user ? (
                    <p className="mt-4 text-sm text-amber-300">
                      Log in to submit a prediction.
                    </p>
                  ) : !predictionOpen ? (
                    <p className="mt-4 text-sm text-slate-400">
                      Predictions are locked once the over begins.
                    </p>
                  ) : (
                    <div className="mt-4 grid grid-cols-2 gap-2">
                      {buckets.map((bucket) => (
                        <button
                          key={bucket.value}
                          disabled={predictionMutation.isPending}
                          onClick={() => predictionMutation.mutate(bucket.value)}
                          className="rounded-lg border border-slate-700 px-3 py-3 text-sm font-semibold hover:border-emerald-400 hover:bg-emerald-500/10 disabled:opacity-50"
                        >
                          {bucket.label}
                        </button>
                      ))}
                    </div>
                  )}

                  {predictionMutation.isError && (
                    <p role="alert" className="mt-3 text-sm text-red-400">
                      {(predictionMutation.error as Error).message}
                    </p>
                  )}

                  {predictionSubmitted && (
                    <p className="mt-3 text-sm text-emerald-400">
                      Prediction submitted for this over.
                    </p>
                  )}
                </section>

                <section className="rounded-2xl border border-slate-800 bg-slate-900 p-5">
                  <div className="flex items-center justify-between gap-3">
                    <h2 className="font-semibold">AI match commentary</h2>
                    <span className="text-xs text-slate-500">Groq-powered</span>
                  </div>

                  {commentaryQuery.isLoading ? (
                    <p className="mt-4 text-sm text-slate-400">
                      Loading commentary...
                    </p>
                  ) : commentaryQuery.isError ? (
                    <p className="mt-4 text-sm text-red-400">
                      Unable to load AI commentary.
                    </p>
                  ) : commentaryQuery.data?.length ? (
                    <div className="mt-4 space-y-3" aria-live="polite">
                      {[...commentaryQuery.data].reverse().map((item) => (
                        <article
                          key={item.id}
                          className="rounded-lg border border-slate-800 bg-slate-950/70 p-3"
                        >
                          <p className="text-sm leading-6 text-slate-200">
                            {item.content}
                          </p>
                          <p className="mt-2 text-xs text-slate-500">
                            {item.ball
                              ? `Innings ${item.ball.innings} · Over ${item.ball.overNumber} · ${item.ball.striker} vs ${item.ball.bowler}`
                              : 'Match commentary'}
                          </p>
                        </article>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-4 text-sm text-slate-400">
                      AI commentary will appear after the next simulator
                      delivery is processed.
                    </p>
                  )}
                </section>

                {summaryQuery.data?.map((summary) => (
                  <section
                    key={summary.id}
                    className="rounded-2xl border border-slate-800 bg-slate-900 p-5"
                  >
                    <h2 className="font-semibold">
                      AI innings {summary.innings} summary
                    </h2>
                    <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm leading-6 text-slate-300">
                      {summary.highlights.map((highlight, index) => (
                        <li key={`${summary.id}-${index}`}>{highlight}</li>
                      ))}
                    </ol>
                  </section>
                ))}

                <section className="rounded-2xl border border-slate-800 bg-slate-900 p-5">
                  <h2 className="font-semibold">Ask Match</h2>
                  <p className="mt-1 text-sm text-slate-400">
                    Ask questions about this match. Answers use predefined
                    queries over verified match scores and persisted deliveries.
                  </p>

                  <form onSubmit={onAskMatch} className="mt-4 space-y-2">
                    <label htmlFor="ask-match" className="sr-only">
                      Ask a question about this match
                    </label>
                    <textarea
                      id="ask-match"
                      value={question}
                      onChange={(event) => setQuestion(event.target.value)}
                      maxLength={500}
                      rows={3}
                      placeholder="What happened in the last few deliveries?"
                      className="w-full resize-y rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm outline-none focus:border-emerald-400"
                    />
                    <button
                      type="submit"
                      disabled={
                        !user ||
                        question.trim().length < 3 ||
                        askMutation.isPending
                      }
                      className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 disabled:opacity-50"
                    >
                      {askMutation.isPending ? 'Thinking...' : 'Ask'}
                    </button>
                  </form>

                  <div className="mt-3 flex flex-wrap gap-2">
                    {[
                      'Who has scored the most runs?',
                      'Who has taken the most wickets?',
                      'What is the current run rate?',
                      'What happened in the last delivery?',
                      'What is the current partnership?',
                    ].map((suggestion) => (
                      <button
                        key={suggestion}
                        type="button"
                        onClick={() => {
                          setQuestion(suggestion)
                          setAiAnswer('')
                        }}
                        className="rounded-full border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:border-emerald-400"
                      >
                        {suggestion}
                      </button>
                    ))}
                  </div>

                  {!user && (
                    <p className="mt-2 text-xs text-amber-300">
                      Log in to use Ask Match.
                    </p>
                  )}

                  {askMutation.isError && (
                    <p role="alert" className="mt-3 text-sm text-red-400">
                      {(askMutation.error as Error).message ||
                        'Unable to answer this question.'}
                    </p>
                  )}

                  {aiAnswer && (
                    <div
                      className={`mt-4 rounded-lg border p-3 ${
                        aiSupported
                          ? 'border-emerald-900/70 bg-emerald-950/30'
                          : 'border-amber-900/70 bg-amber-950/20'
                      }`}
                    >
                      <p
                        className={`text-xs font-semibold uppercase tracking-wide ${
                          aiSupported ? 'text-emerald-300' : 'text-amber-300'
                        }`}
                      >
                        {aiSupported
                          ? 'AI answer · verified match data'
                          : 'Outside supported match data'}
                      </p>
                      <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-200">
                        {aiAnswer}
                      </p>
                    </div>
                  )}
                </section>

                <section className="rounded-2xl border border-slate-800 bg-slate-900 p-5">
                  <h2 className="font-semibold">Live ball feed</h2>
                  <span className="text-xs text-slate-500">
                    Latest {recentBalls.length} deliveries
                  </span>

                  {recentBalls.length === 0 ? (
                    <p className="mt-5 text-sm text-slate-400">
                      Waiting for ball events...
                    </p>
                  ) : (
                    <div className="mt-4 space-y-3">
                      {recentBalls.map((ball) => (
                        <div
                          key={ball.seq}
                          className="flex items-center justify-between border-b border-slate-800 pb-3 text-sm"
                        >
                          <div>
                            <p className="font-medium text-slate-200">
                              {ball.bowler} to {ball.striker}
                            </p>
                            <p className="mt-1 text-xs text-slate-500">
                              Innings {ball.innings} · Over {ball.overNumber}
                            </p>
                          </div>
                          <span
                            className={`min-w-10 rounded-lg px-3 py-2 text-center font-bold ${
                              ball.isWicket
                                ? 'bg-red-500/15 text-red-300'
                                : ball.totalRuns >= 4
                                  ? 'bg-emerald-500/15 text-emerald-300'
                                  : 'bg-slate-800 text-white'
                            }`}
                          >
                            {deliveryLabel(ball)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>

              <div className="space-y-6">
                <section className="rounded-2xl border border-slate-800 bg-slate-900 p-5">
                  <div className="flex items-center gap-2">
                    <Trophy className="text-amber-400" size={19} />
                    <h2 className="font-semibold">Leaderboard</h2>
                  </div>

                  {leaderboardQuery.isLoading ? (
                    <p className="mt-4 text-sm text-slate-400">
                      Loading rankings...
                    </p>
                  ) : leaderboardQuery.isError ? (
                    <p className="mt-4 text-sm text-red-400">
                      Unable to load leaderboard.
                    </p>
                  ) : leaderboardQuery.data?.length ? (
                    <ol className="mt-4 space-y-3">
                      {leaderboardQuery.data.map((entry) => (
                        <li
                          key={entry.userId}
                          className="flex items-center justify-between border-b border-slate-800 pb-3 text-sm"
                        >
                          <span>
                            <span className="mr-3 text-slate-500">
                              #{entry.rank}
                            </span>
                            <span className="font-medium">{entry.name}</span>
                          </span>
                          <span className="font-bold text-emerald-400">
                            {entry.points} pts
                          </span>
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <p className="mt-4 text-sm text-slate-400">
                      No predictions scored yet.
                    </p>
                  )}
                </section>

                <section className="rounded-2xl border border-slate-800 bg-slate-900 p-5">
                  <h2 className="font-semibold">Live fan chat</h2>

                  <div
                    className="mt-4 max-h-80 space-y-3 overflow-y-auto"
                    aria-live="polite"
                  >
                    {messages.length === 0 ? (
                      <p className="text-sm text-slate-400">
                        No messages yet. Start the conversation.
                      </p>
                    ) : (
                      messages.map((message) => (
                        <article
                          key={message.id}
                          className="rounded-lg bg-slate-800/70 p-3"
                        >
                          <p className="text-xs font-semibold text-emerald-300">
                            {message.userName}
                          </p>
                          <p className="mt-1 break-words text-sm text-slate-200">
                            {message.text}
                          </p>
                        </article>
                      ))
                    )}
                  </div>

                  {user ? (
                    <form onSubmit={onSendChat} className="mt-4">
                      <label htmlFor="chat-message" className="sr-only">
                        Chat message
                      </label>
                      <div className="flex gap-2">
                        <input
                          id="chat-message"
                          value={chatText}
                          onChange={(event) => setChatText(event.target.value)}
                          maxLength={500}
                          placeholder="Share your thoughts..."
                          className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm outline-none focus:border-emerald-400"
                        />
                        <button
                          type="submit"
                          disabled={!chatText.trim() || chatMutation.isPending}
                          aria-label="Send chat message"
                          className="rounded-lg bg-emerald-500 px-3 text-slate-950 disabled:opacity-50"
                        >
                          <Send size={17} />
                        </button>
                      </div>

                      <p className="mt-2 text-xs text-slate-500">
                        Maximum 5 messages per 10 seconds.
                      </p>

                      {chatError && (
                        <p role="alert" className="mt-2 text-sm text-red-400">
                          {chatError}
                        </p>
                      )}
                    </form>
                  ) : (
                    <p className="mt-4 text-sm text-amber-300">
                      Log in to participate in chat.
                    </p>
                  )}
                </section>
              </div>
            </div>
          </>
        )}
      </div>
    </main>
  )
}

export default MatchCentre
