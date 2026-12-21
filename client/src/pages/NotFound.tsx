
import { Link } from 'react-router-dom'

function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-slate-950 p-6 text-white">
      <h1 className="text-6xl font-bold">404</h1>
      <p className="mt-4 text-slate-400">Page not found.</p>
      <Link to="/" className="mt-6 text-emerald-400 hover:underline">
        Return to Dashboard
      </Link>
    </main>
  )
}

export default NotFound
