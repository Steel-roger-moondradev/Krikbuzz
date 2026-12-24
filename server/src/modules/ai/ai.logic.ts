export type AskIntent = 'highest_scorer' | 'most_wickets' | 'current_score' | 'run_rate' | 'last_delivery' | 'player_score' | 'partnership' | 'unknown'

export function classifyIntent(question: string, playerNames: string[] = []): { intent: AskIntent; player?: string } {
  const q = question.toLowerCase()
  if (/most runs|highest scor|top scor|scored the most/.test(q)) return { intent: 'highest_scorer' }
  if (/most wickets|highest wicket|top wicket/.test(q)) return { intent: 'most_wickets' }
  if (/run rate|run-rate|\.rr\b/.test(q)) return { intent: 'run_rate' }
  if (/last (ball|delivery)|previous (ball|delivery)|what happened last/.test(q)) return { intent: 'last_delivery' }
  if (/partnership|stand between/.test(q)) return { intent: 'partnership' }
  const player = [...playerNames].sort((a, b) => b.length - a.length).find((name) => q.includes(name.toLowerCase()))
  if (player && /(runs|score|scored|batting)/.test(q)) return { intent: 'player_score', player }
  if (/current score|score now|how many runs|scoreboard|what is the score/.test(q)) return { intent: 'current_score' }
  return { intent: 'unknown' }
}
