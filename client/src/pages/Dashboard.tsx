
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  Activity,
  CalendarDays,
  MapPin,
  RefreshCw,
  LogOut,
} from 'lucide-react'

import { fetchMatches } from '../api/matchApi'
import { useAuthStore } from '../stores/authStore'
import type { Match } from '../types/match'

function formatOvers(legalBalls: number): string {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`
}

function formatMatchDate(date: string): string {
  return new Date(date).toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
}

function MatchCard({ match }: { match: Match }) {
  const isLive = match.status === 'LIVE'
  const isPaused = isLive && match.simulatorPaused === true

  return (
    <article className="rounded-xl border border-slate-800 bg-slate-900 p-5 transition hover:border-slate-700">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-sm font-medium text-slate-400">
          {match.title}
        </span>

        <span
          className={`rounded-full px-3 py-1 text-xs font-semibold ${
            isLive && !isPaused
              ? 'bg-red-500/10 text-red-400'
              : isPaused
                ? 'bg-amber-500/10 text-amber-300'
              : match.status === 'COMPLETED'
                ? 'bg-slate-700 text-slate-300'
                : 'bg-amber-500/10 text-amber-400'
          }`}
        >
          {isLive && !isPaused && (
            <span className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-red-400" />
          )}
          {isPaused ? 'PAUSED' : match.status}
        </span>
      </div>

      <div className="mt-6 grid grid-cols-[1fr_auto_1fr] items-center gap-3">
        <div>
          <p className="text-lg font-bold text-white">
            {match.teamAShort}
          </p>
          <p className="mt-1 text-sm text-slate-400">{match.teamA}</p>
        </div>

        <span className="text-sm font-semibold text-slate-500">VS</span>

        <div className="text-right">
          <p className="text-lg font-bold text-white">
            {match.teamBShort}
          </p>
          <p className="mt-1 text-sm text-slate-400">{match.teamB}</p>
        </div>
      </div>

      <div className="mt-6 border-t border-slate-800 pt-4">
        {isLive ? (
          <div>
            <p className="text-2xl font-bold text-white">
              {match.runs}/{match.wickets}
            </p>
            <p className="mt-1 text-sm text-slate-400">
              Innings {match.currentInnings} · Overs{' '}
              {formatOvers(match.legalBalls)}
            </p>
          </div>
        ) : (
          <p className="text-sm text-slate-400">
            {formatMatchDate(match.startTime)}
          </p>
        )}

        {match.venue && (
          <p className="mt-3 flex items-center gap-2 text-sm text-slate-500">
            <MapPin size={15} />
            {match.venue}
          </p>
        )}
      </div>

      <Link
        to={`/matches/${match.id}`}
        className="mt-5 inline-flex w-full items-center justify-center rounded-lg bg-emerald-500 px-4 py-2.5 font-semibold text-slate-950 transition hover:bg-emerald-400"
      >
        Open Match Centre
      </Link>
    </article>
  )
}

function Dashboard() {
  const user = useAuthStore((state) => state.user)
  const logout = useAuthStore((state) => state.logout)

  const {
    data: matches,
    isLoading,
    isError,
    error,
    refetch,
    isFetching,
  } = useQuery({
    queryKey: ['matches'],
    queryFn: fetchMatches,
  })

  return (
    <main className="min-h-screen bg-slate-950 px-6 py-12 text-white">
      <div className="mx-auto max-w-6xl">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold">Krikbuzz Live</h1>
            <p className="mt-2 text-slate-400">
              Your real-time cricket match centre.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {user ? (
              <>
                <span className="text-sm text-slate-300">
                  Welcome,{' '}
                  <span className="font-semibold text-white">
                    {user.name}
                  </span>
                </span>

                {user.role === 'ADMIN' && (
                  <Link to="/admin" className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400">
                    Admin Console
                  </Link>
                )}

                <button
                  type="button"
                  onClick={logout}
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-700 px-4 py-2 text-sm text-slate-300 transition hover:bg-slate-800"
                >
                  <LogOut size={16} />
                  Logout
                </button>
              </>
            ) : (
              <>
                <Link
                  to="/login"
                  className="rounded-lg border border-slate-700 px-4 py-2 text-sm font-medium text-slate-300 transition hover:bg-slate-800"
                >
                  Login
                </Link>

                <Link
                  to="/signup"
                  className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400"
                >
                  Sign Up
                </Link>
              </>
            )}

            <button
              type="button"
              onClick={() => void refetch()}
              disabled={isFetching}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-700 px-4 py-2 text-sm text-slate-300 transition hover:bg-slate-800 disabled:opacity-50"
            >
              <RefreshCw
                size={16}
                className={isFetching ? 'animate-spin' : ''}
              />
              Refresh
            </button>
          </div>
        </header>

        <section className="mt-10">
          <div className="mb-5 flex items-center gap-2">
            <Activity size={20} className="text-emerald-400" />
            <h2 className="text-xl font-semibold">Matches</h2>

            {matches && (
              <span className="text-sm text-slate-500">
                ({matches.length})
              </span>
            )}
          </div>

          {isLoading && (
            <div className="rounded-xl border border-slate-800 bg-slate-900 p-8 text-center">
              <RefreshCw className="mx-auto animate-spin text-emerald-400" />
              <p className="mt-3 text-sm text-slate-400">
                Loading matches...
              </p>
            </div>
          )}

          {isError && (
            <div className="rounded-xl border border-red-900/50 bg-red-950/20 p-6">
              <h3 className="font-semibold text-red-400">
                Unable to load matches
              </h3>
              <p className="mt-2 text-sm text-slate-400">
                {error instanceof Error
                  ? error.message
                  : 'An unexpected error occurred.'}
              </p>

              <button
                type="button"
                onClick={() => void refetch()}
                className="mt-4 rounded-lg bg-red-500 px-4 py-2 text-sm font-semibold text-white hover:bg-red-400"
              >
                Try again
              </button>
            </div>
          )}

          {!isLoading && !isError && matches?.length === 0 && (
            <div className="rounded-xl border border-slate-800 bg-slate-900 p-8 text-center">
              <CalendarDays
                className="mx-auto text-slate-500"
                size={28}
              />
              <h3 className="mt-3 font-semibold">
                No matches available
              </h3>
              <p className="mt-2 text-sm text-slate-400">
                Check back when matches are added.
              </p>
            </div>
          )}

          {!isLoading && !isError && matches && matches.length > 0 && (
            <div className="grid gap-5 md:grid-cols-2">
              {matches.map((match) => (
                <MatchCard key={match.id} match={match} />
              ))}
            </div>
          )}
        </section>
      </div>
    </main>
  )
}

export default Dashboard
