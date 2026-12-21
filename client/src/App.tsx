import { useState } from 'react'
import reactLogo from './assets/react.svg'
import viteLogo from '/vite.svg'
import './App.css'


function App() {
  return (
    <main className="min-h-screen bg-slate-950 flex items-center justify-center p-6">
      <div className="rounded-2xl border border-slate-800 bg-slate-900 p-10 text-center">
        <h1 className="text-4xl font-bold text-white">
          Krikbuzz Live
        </h1>

        <p className="mt-3 text-slate-400">
          Your real-time cricket experience starts here.
        </p>

        <span className="mt-6 inline-block rounded-full bg-emerald-500/10 px-4 py-2 text-sm font-semibold text-emerald-400">
          Frontend foundation ready
        </span>
      </div>
    </main>
  )
}

export default App

