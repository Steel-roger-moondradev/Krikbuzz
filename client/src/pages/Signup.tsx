
import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import axios from 'axios'

import { signupUser } from '../api/authApi'
import { useAuthStore } from '../stores/authStore'

function Signup() {
  const navigate = useNavigate()
  const setAuth = useAuthStore((state) => state.setAuth)

  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setLoading(true)

    try {
      const result = await signupUser({
        name: name.trim(),
        email: email.trim(),
        password,
      })

      setAuth(result.token, result.user)
      navigate('/', { replace: true })
    } catch (err) {
      if (axios.isAxiosError(err)) {
        setError(
          err.response?.data?.error?.message ??
          'Unable to create account. Please try again.',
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
        <span className="auth-eyebrow">GET CLOSER TO THE GAME</span>
        <h1 className="text-2xl font-bold">Join the action<span className="title-period">.</span></h1>
        <p className="mt-2 text-slate-400">Create your Krikbuzz Live account.</p>

        <form onSubmit={handleSubmit} className="mt-8 space-y-4">
          <input
            type="text"
            value={name}
            onChange={(event) => setName(event.target.value)}
            aria-label="Full name"
            placeholder="Full name"
            autoComplete="name"
            minLength={2}
            maxLength={50}
            required
            className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 outline-none focus:border-emerald-500"
          />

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
            aria-label="Password (minimum 8 characters)"
            placeholder="Password (minimum 8 characters)"
            autoComplete="new-password"
            minLength={8}
            maxLength={72}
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
            {loading ? 'Setting up your seat...' : <>Create your account <span aria-hidden="true">↗</span></>}
          </button>
        </form>

        <p className="mt-6 text-sm text-slate-400">
          Already registered?{' '}
          <Link to="/login" className="text-emerald-400">
            Login
          </Link>
        </p>
      </section>
    </main>
  )
}

export default Signup
