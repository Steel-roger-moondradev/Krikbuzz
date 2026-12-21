
import { Link, useParams } from 'react-router-dom'

function MatchCentre() {
  const { matchId } = useParams<{ matchId: string }>()

  return (
    <main className="min-h-screen bg-slate-950 p-6 text-white">
      <div className="mx-auto max-w-6xl">
        <Link to="/" className="text-emerald-400 hover:underline">
          ← Back to Dashboard
        </Link>

        <section className="mt-8 rounded-xl border border-slate-800 bg-slate-900 p-8">
          <p className="text-sm font-semibold uppercase tracking-wider text-emerald-400">
            Match Centre
          </p>
          <h1 className="mt-3 text-3xl font-bold">
            Match: {matchId}
          </h1>
          <p className="mt-3 text-slate-400">
            Live score, ball-by-ball commentary and fan interaction will appear here.
          </p>
        </section>
      </div>
    </main>
  )
}

export default MatchCentre
