
import { Link } from 'react-router-dom'

function Login() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-950 p-6 text-white">
      <section className="w-full max-w-md rounded-xl border border-slate-800 bg-slate-900 p-8">
        <h1 className="text-2xl font-bold">Welcome back</h1>
        <p className="mt-2 text-slate-400">Login to Krikbuzz Live.</p>

        <form className="mt-8 space-y-4">
          <input
            type="email"
            placeholder="Email address"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 outline-none focus:border-emerald-500"
          />
          <input
            type="password"
            placeholder="Password"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 outline-none focus:border-emerald-500"
          />
          <button
            type="button"
            className="w-full rounded-lg bg-emerald-500 p-3 font-semibold text-slate-950"
          >
            Login
          </button>
        </form>

        <p className="mt-6 text-sm text-slate-400">
          New here? <Link to="/signup" className="text-emerald-400">Create an account</Link>
        </p>
      </section>
    </main>
  )
}

export default Login
