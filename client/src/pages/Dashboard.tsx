
import { Link } from 'react-router-dom'

function Dashboard() {
  return (
    <main className="min-h-screen bg-slate-950 px-6 py-12 text-white">
      <div className="mx-auto max-w-6xl">
        <h1 className="text-3xl font-bold">Krikbuzz Live</h1>
        <p className="mt-2 text-slate-400">
          Your real-time cricket match centre.
        </p>

        <section className="mt-10 rounded-xl border border-slate-800 bg-slate-900 p-6">
          <h2 className="text-xl font-semibold">Demo Match</h2>
          <p className="mt-2 text-slate-400">
            Live match experience coming soon.
          </p>
          <Link
            to="/matches/demo"
            className="mt-5 inline-block rounded-lg bg-emerald-500 px-5 py-2 font-semibold text-slate-950 hover:bg-emerald-400"
          >
            Open Match Centre
          </Link>
        </section>
      </div>
    </main>
  )
}

export default Dashboard
