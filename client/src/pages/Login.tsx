
import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import axios from 'axios'

import { loginUser } from '../api/authApi'
import { useAuthStore } from '../stores/authStore'

function Login() {
  const navigate = useNavigate()
  const setAuth = useAuthStore((state) => state.setAuth)

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setLoading(true)

    try {
      const result = await loginUser({
        email: email.trim(),
        password,
      })

      setAuth(result.token, result.user)
      navigate('/', { replace: true })
    } catch (err) {
      if (axios.isAxiosError(err)) {
        setError(
          err.response?.data?.error?.message ??
          'Unable to login. Please try again.',
        )
      } else {
        setError('Something went wrong. Please try again.')
      }
    } finally {
      setLoading(false)
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-950 p-6 text-white">
      <section className="auth-card w-full max-w-md rounded-xl border border-slate-800 bg-slate-900 p-8">
        <Link to="/" className="auth-brand"><span className="brand-ball">K</span> KRIK<span className="brand-accent">BUZZ</span></Link>
        <span className="auth-eyebrow">YOUR SEAT IS WAITING</span>
        <h1 className="text-2xl font-bold">Welcome back<span className="title-period">.</span></h1>
        <p className="mt-2 text-slate-400">Pick up where the action left off.</p>

        <form onSubmit={handleSubmit} className="mt-8 space-y-4">
          <input
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            aria-label="Email address"
            placeholder="Email address"
            autoComplete="email"
            required
            className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 outline-none focus:border-emerald-500"
          />

          <input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            aria-label="Password"
            placeholder="Password"
            autoComplete="current-password"
            required
            className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 outline-none focus:border-emerald-500"
          />

          {error && (
            <p role="alert" className="text-sm text-red-400">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-lg bg-emerald-500 p-3 font-semibold text-slate-950 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {loading ? 'Getting you in...' : <>Enter the match centre <span aria-hidden="true">↗</span></>}
          </button>
        </form>

        <p className="mt-6 text-sm text-slate-400">
          New here?{' '}
          <Link to="/signup" className="text-emerald-400">
            Create an account
          </Link>
        </p>
      </section>
    </main>
  )
}

export default Login
