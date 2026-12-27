import { env } from '../../config/env.js'
import { prisma } from '../../config/prisma.js'
import { buildDeterministicHighlights, generateInningsSummary } from './ai.provider.js'
import { publishMatchEvent } from '../realtime/event-bus.js'

const POLL_MS = 1_500
const MAX_ATTEMPTS = 3
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
let running = false
let runner: Promise<void> | null = null

interface SummaryJob { id: string; matchId: string; innings: number; attempts: number }

async function processOne(): Promise<boolean> {
  const now = new Date()
  const stale = new Date(now.getTime() - 30_000)
  const candidates = await prisma.$queryRaw<SummaryJob[]>`
    SELECT id, "matchId", innings, attempts
    FROM "InningsSummary"
    WHERE (status = 'PENDING' AND "availableAt" <= ${now})
       OR (status = 'PROCESSING' AND "lockedAt" <= ${stale})
    ORDER BY "availableAt" ASC, "createdAt" ASC
    LIMIT 1
  `
  const candidate = candidates[0]
  if (!candidate) return false

  const lockTime = new Date()
  const claimed = await prisma.$queryRaw<Array<{ id: string }>>`
    UPDATE "InningsSummary"
    SET status = 'PROCESSING', "lockedAt" = ${lockTime}, attempts = attempts + 1, "updatedAt" = NOW()
    WHERE id = ${candidate.id}
      AND ((status = 'PENDING' AND "availableAt" <= ${now})
        OR (status = 'PROCESSING' AND "lockedAt" <= ${stale}))
    RETURNING id
  `
  if (claimed.length !== 1) return true

  try {
    const [balls, score] = await Promise.all([
      prisma.ball.findMany({ where: { matchId: candidate.matchId, innings: candidate.innings }, orderBy: { seq: 'asc' }, select: { seq: true, striker: true, bowler: true, batterRuns: true, extraRuns: true, totalRuns: true, isWicket: true, wicketType: true, isLegalDelivery: true } }),
      prisma.ball.aggregate({ where: { matchId: candidate.matchId, innings: candidate.innings }, _sum: { totalRuns: true, batterRuns: true }, _count: { _all: true } }),
    ])
    const playerTotals = new Map<string, number>()
    const bowlerWickets = new Map<string, number>()
    for (const ball of balls) {
      playerTotals.set(ball.striker, (playerTotals.get(ball.striker) ?? 0) + ball.batterRuns)
      if (ball.isWicket && !['RUN_OUT', 'RETIRED_HURT', 'OBSTRUCTING_THE_FIELD'].includes(ball.wicketType ?? '')) {
        bowlerWickets.set(ball.bowler, (bowlerWickets.get(ball.bowler) ?? 0) + 1)
      }
    }
    const topBatter = [...playerTotals.entries()].sort((a, b) => b[1] - a[1])[0]
    const topBowler = [...bowlerWickets.entries()].sort((a, b) => b[1] - a[1])[0]
    const legalBalls = balls.filter((ball) => ball.isLegalDelivery).length
    const facts = {
      innings: candidate.innings,
      totalRuns: score._sum.totalRuns ?? 0,
      batterRuns: score._sum.batterRuns ?? 0,
      wickets: balls.filter((ball) => ball.isWicket).length,
      deliveries: score._count._all,
      overs: `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`,
      topBatter: topBatter ? { name: topBatter[0], runs: topBatter[1] } : null,
      leadingWicketTaker: topBowler ? { name: topBowler[0], wickets: topBowler[1] } : null,
    }
    const match = await prisma.match.findUnique({
      where: { id: candidate.matchId },
      select: { aiInningsSummaryEnabled: true },
    })
    const aiEnabled = match?.aiInningsSummaryEnabled === true && Boolean(env.GROQ_COMMENTARY_SUMMARY_API_KEY)
    const generated = aiEnabled
      ? await generateInningsSummary(facts)
      : {
          highlights: buildDeterministicHighlights(facts),
          model: 'deterministic-fallback',
        }
    const { highlights, model } = generated
    const saved = await prisma.$queryRaw<Array<{ id: string }>>`
      UPDATE "InningsSummary"
      SET highlights = ${JSON.stringify(highlights)}::jsonb,
          status = 'COMPLETED', model = ${model}, "lockedAt" = NULL,
          "lastError" = NULL, "updatedAt" = NOW()
      WHERE id = ${candidate.id} AND status = 'PROCESSING' AND "lockedAt" = ${lockTime}
      RETURNING id
    `
    if (saved.length === 1) {
      await publishMatchEvent({ type: 'summary', matchId: candidate.matchId, innings: candidate.innings, highlights })
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown summary error'
    const nextStatus = candidate.attempts + 1 < MAX_ATTEMPTS ? 'PENDING' : 'FAILED'
    const delay = [2_000, 5_000, 15_000][candidate.attempts] ?? 15_000
    await prisma.$executeRaw`
      UPDATE "InningsSummary"
      SET status = ${nextStatus}::"SummaryStatus", "availableAt" = ${new Date(Date.now() + delay)},
          "lockedAt" = NULL, "lastError" = ${message.slice(0, 1_000)}, "updatedAt" = NOW()
      WHERE id = ${candidate.id} AND status = 'PROCESSING' AND "lockedAt" = ${lockTime}
    `
    console.error('[AI summary] Job failed:', message)
  }
  return true
}

export function startInningsSummaryWorker(): () => Promise<void> {
  if (running) return async () => undefined
  if (!env.GROQ_COMMENTARY_SUMMARY_API_KEY) console.warn('[AI summary] Optional Groq account is not configured; deterministic highlights fallback is enabled')
  running = true
  runner = (async () => {
    while (running) {
      try { if (!(await processOne())) await sleep(POLL_MS) }
      catch (error) { console.error('[AI summary] Worker loop error:', error); await sleep(POLL_MS) }
    }
  })()
  return async () => { running = false; if (runner) await runner; runner = null }
}
