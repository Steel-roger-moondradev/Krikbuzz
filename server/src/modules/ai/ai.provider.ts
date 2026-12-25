import { env } from '../../config/env.js'

export type ModerationDecision = 'ALLOW' | 'REJECT'
export interface AiProvider {
  generateCommentary(prompt: string): Promise<string>
  answerQuestion(question: string, facts: unknown): Promise<string>
  summarizeInnings(facts: unknown): Promise<string[]>
  moderateChat(text: string): Promise<ModerationDecision>
}

const API_URL = 'https://api.groq.com/openai/v1/chat/completions'
const REQUEST_TIMEOUT_MS = 8_000
const MAX_RETRIES = 1
const REQUESTS_PER_MINUTE = 30
const requestTimestamps: number[] = []

function enforceProviderLimit(): void {
  const now = Date.now()
  while (requestTimestamps.length && now - requestTimestamps[0]! >= 60_000) requestTimestamps.shift()
  if (requestTimestamps.length >= REQUESTS_PER_MINUTE) throw new Error('AI provider request limit reached; retry shortly')
  requestTimestamps.push(now)
}

interface GroqPayload {
  choices?: Array<{ message?: { content?: string | null } }>
  error?: { message?: string }
}

async function groqChat(system: string, user: string, maxTokens = 240): Promise<string> {
  if (!env.GROQ_API_KEY) throw new Error('GROQ_API_KEY is not configured')
  enforceProviderLimit()
  let lastError: unknown
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    try {
      const response = await fetch(API_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${env.GROQ_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: env.GROQ_MODEL,
          temperature: 0,
          max_tokens: maxTokens,
          messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
      if (!response.ok) {
        const detail = (await response.text()).slice(0, 250)
        if (attempt < MAX_RETRIES && (response.status === 429 || response.status >= 500)) {
          await new Promise((resolve) => setTimeout(resolve, 500))
          continue
        }
        throw new Error(`Groq request failed (${response.status}): ${detail}`)
      }
      const payload = await response.json() as GroqPayload
      const content = payload.choices?.[0]?.message?.content?.trim()
      if (!content) throw new Error(payload.error?.message ?? 'Groq returned an empty response')
      return content
    } catch (error) {
      lastError = error
      if (attempt < MAX_RETRIES && error instanceof TypeError) {
        await new Promise((resolve) => setTimeout(resolve, 500))
        continue
      }
      break
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Groq request failed')
}

export const groqProvider: AiProvider = {
  generateCommentary: (prompt) => groqChat(
    'You are a precise cricket commentator. Use only the supplied persisted delivery facts. Do not invent crowd reactions, field placements, match context, statistics or outcomes. Return at most two concise sentences.',
    prompt,
    120,
  ),
  answerQuestion: (question, facts) => groqChat(
    'You are Krikbuzz Live. Answer only from the verified JSON facts supplied by the server. Do not infer missing statistics or introduce outside cricket knowledge. If facts are insufficient, say so. Keep the answer concise.',
    `VERIFIED MATCH FACTS (JSON):\n${JSON.stringify(facts)}\n\nQUESTION:\n${question}`,
    180,
  ),
  summarizeInnings: async (facts) => {
    try {
      const content = await groqChat(
        'Create exactly three short factual highlights for this completed cricket innings. Use only the supplied statistics. Return valid JSON as an array of exactly three strings, with no markdown.',
        JSON.stringify(facts),
        220,
      )
      const parsed = JSON.parse(content) as unknown
      if (!Array.isArray(parsed) || parsed.length !== 3 || parsed.some((item) => typeof item !== 'string' || !item.trim())) {
        throw new Error('Groq returned an invalid innings summary')
      }
      return parsed.map((item) => item.trim().slice(0, 240))
    } catch (error) {
      console.warn('[AI summary] Using deterministic highlights fallback:', error instanceof Error ? error.message : 'unknown provider error')
      return buildDeterministicHighlights(facts)
    }
  },
  moderateChat: async (text) => {
    const content = await groqChat(
      'Classify a message for a cricket fan chat. Allow ordinary cricket discussion and respectful disagreement. Reject harassment, hate, threats, sexual content, personal information and abusive profanity. Return only JSON: {"decision":"ALLOW"} or {"decision":"REJECT"}.',
      text,
      40,
    )
    const parsed = JSON.parse(content) as { decision?: string }
    if (parsed.decision !== 'ALLOW' && parsed.decision !== 'REJECT') throw new Error('Invalid moderation response')
    return parsed.decision
  },
}

/** Build three factual highlights exclusively from persisted innings aggregates. */
export function buildDeterministicHighlights(input: unknown): string[] {
  const facts = (input && typeof input === 'object' ? input : {}) as {
    innings?: number
    totalRuns?: number
    wickets?: number
    deliveries?: number
    overs?: string
    batterRuns?: number
    topBatter?: { name?: string; runs?: number } | null
    leadingWicketTaker?: { name?: string; wickets?: number } | null
  }
  const innings = Number.isFinite(facts.innings) ? facts.innings : 0
  const runs = Number.isFinite(facts.totalRuns) ? facts.totalRuns : 0
  const wickets = Number.isFinite(facts.wickets) ? facts.wickets : 0
  const deliveries = Number.isFinite(facts.deliveries) ? facts.deliveries : 0
  const overs = typeof facts.overs === 'string' ? facts.overs : '0.0'
  const batter = facts.topBatter
  const bowler = facts.leadingWicketTaker

  const scoreLine = `Innings ${innings} finished on ${runs}/${wickets} after ${overs} overs.`
  const battingLine = batter && typeof batter.name === 'string' && Number.isFinite(batter.runs)
    ? `${batter.name} was the leading run-scorer with ${batter.runs} runs.`
    : `The innings recorded ${Number.isFinite(facts.batterRuns) ? facts.batterRuns : 0} runs from the bat.`
  const bowlingLine = bowler && typeof bowler.name === 'string' && Number.isFinite(bowler.wickets)
    ? `${bowler.name} took ${bowler.wickets} wickets.`
    : `${deliveries} deliveries were recorded in the innings.`
  return [scoreLine, battingLine, bowlingLine]
}

export function getAiProvider(): AiProvider {
  return groqProvider
}
