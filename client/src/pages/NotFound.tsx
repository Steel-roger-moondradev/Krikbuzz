
import { Link } from 'react-router-dom'

function NotFound() {
  return (
    <main className="not-found flex min-h-screen flex-col items-center justify-center bg-slate-950 p-6 text-white">
      <span className="auth-brand"><span className="brand-ball">K</span> KRIK<span className="brand-accent">BUZZ</span></span>
      <span className="not-found-code">404 <i>·</i> OUT OF BOUNDS</span>
      <h1>Looks like that ball<br />went <em>wide.</em></h1>
      <p>The page you’re after isn’t in play.</p>
      <Link to="/" className="not-found-link">Back to the match centre <span aria-hidden="true">↗</span></Link>
    </main>
  )
}

export default NotFound
