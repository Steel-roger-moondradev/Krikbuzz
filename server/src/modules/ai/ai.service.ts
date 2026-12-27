
import { env } from '../../config/env.js'
import { prisma } from '../../config/prisma.js'
import { ApiError } from '../../middleware/error.middleware.js'
import { getAiProvider } from './ai.provider.js'
import { classifyIntent, type AskIntent } from './ai.logic.js'

export async function getCommentary(matchId: string) {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  })

  if (!match) {
    throw new ApiError(404, 'MATCH_NOT_FOUND', 'Match not found')
  }

  return prisma.commentary.findMany({
    where: { matchId, status: 'COMPLETED' },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 30,
    select: {
      id: true,
      content: true,
      model: true,
      createdAt: true,
      ball: {
        select: {
          id: true,
          seq: true,
          innings: true,
          overNumber: true,
          totalRuns: true,
          isWicket: true,
          striker: true,
          bowler: true,
        },
      },
    },
  }).then((rows) => rows.reverse())
}

function fallbackAnswer(
  intent: AskIntent,
  facts: Record<string, unknown>,
): string {
  switch (intent) {
    case 'current_score':
      return `${String(facts.battingTeam)} are ${String(facts.runs)}/${String(facts.wickets)} after ${String(facts.overs)} overs.`

    case 'run_rate':
      return `The current run rate is ${String(facts.runRate)} runs per over.`

    case 'highest_scorer':
      return facts.player
        ? `${String(facts.player)} is the top scorer with ${String(facts.runs)} runs.`
        : 'No batter statistics are available yet.'

    case 'most_wickets':
      if (facts.noWicketsYet === true) {
        return 'No wickets have fallen yet in this innings.'
      }

      if (facts.bowler) {
        return `${String(facts.bowler)} has taken ${String(facts.wickets)} wickets.`
      }

      return 'Wickets have fallen, but no bowler has been credited with a wicket.'

    case 'last_delivery':
      return facts.description
        ? String(facts.description)
        : 'No delivery has been recorded yet.'

    case 'player_score':
      return `${String(facts.player)} has scored ${String(facts.runs)} runs from ${String(facts.ballsFaced)} balls.`

    case 'partnership':
      return `The current partnership between ${Array.isArray(facts.batters) ? facts.batters.join(' and ') : 'the current batters'} has added ${String(facts.runs)} runs.`

    default:
      return 'I can answer questions about this match only when the required statistics are available.'
  }
}

export async function askMatch(matchId: string, question: string) {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: {
      id: true,
      teamA: true,
      teamB: true,
      currentInnings: true,
      runs: true,
      wickets: true,
      legalBalls: true,
      status: true,
      aiAskEnabled: true,
    },
  })

  if (!match) {
    throw new ApiError(404, 'MATCH_NOT_FOUND', 'Match not found')
  }

  const names = await prisma.$queryRaw<Array<{ name: string }>>`
    SELECT DISTINCT player AS name FROM (
      SELECT "striker" AS player
      FROM "Ball"
      WHERE "matchId" = ${matchId}

      UNION

      SELECT "nonStriker" AS player
      FROM "Ball"
      WHERE "matchId" = ${matchId}
    ) players
  `

  const classified = classifyIntent(
    question,
    names.map((item) => item.name),
  )

  if (classified.intent === 'unknown') {
    return {
      answer: 'I can only answer questions supported by this match’s stored score and delivery data. Try asking about the current score, run rate, top scorer, wickets, a player’s score, the last delivery or the partnership.',
      model: 'rule-based-refusal',
      intent: 'unknown',
      supported: false,
    }
  }

  const overs = `${Math.floor(match.legalBalls / 6)}.${match.legalBalls % 6}`

  const runRate =
    match.legalBalls > 0
      ? Number((match.runs / (match.legalBalls / 6)).toFixed(2))
      : 0

  let facts: Record<string, unknown>

  switch (classified.intent) {
    case 'current_score':
      facts = {
        battingTeam:
          match.currentInnings === 1 ? match.teamA : match.teamB,
        runs: match.runs,
        wickets: match.wickets,
        overs,
        innings: match.currentInnings,
        status: match.status,
      }
      break

    case 'run_rate':
      facts = {
        runs: match.runs,
        legalBalls: match.legalBalls,
        overs,
        runRate,
      }
      break

    case 'highest_scorer': {
      const rows = await prisma.$queryRaw<
        Array<{ player: string; runs: number }>
      >`
        SELECT
          "striker" AS player,
          COALESCE(SUM("batterRuns"), 0)::int AS runs
        FROM "Ball"
        WHERE "matchId" = ${matchId}
          AND "innings" = ${match.currentInnings}
        GROUP BY "striker"
        ORDER BY runs DESC, player ASC
        LIMIT 1
      `

      facts = rows[0]
        ? {
            player: rows[0].player,
            runs: rows[0].runs,
          }
        : {}

      break
    }

    case 'most_wickets': {
      // Zero wickets is a valid match state, not missing data.
      if (match.wickets === 0) {
        facts = {
          noWicketsYet: true,
          wickets: 0,
          innings: match.currentInnings,
        }
        break
      }

      const rows = await prisma.$queryRaw<
        Array<{ bowler: string; wickets: number }>
      >`
        SELECT
          "bowler",
          COUNT(*)::int AS wickets
        FROM "Ball"
        WHERE "matchId" = ${matchId}
          AND "innings" = ${match.currentInnings}
          AND "isWicket" = true
          AND COALESCE("wicketType", '') NOT IN (
            'RUN_OUT',
            'RETIRED_HURT',
            'OBSTRUCTING_THE_FIELD'
          )
        GROUP BY "bowler"
        ORDER BY wickets DESC, "bowler" ASC
        LIMIT 1
      `

      facts = rows[0]
        ? {
            bowler: rows[0].bowler,
            wickets: rows[0].wickets,
          }
        : {
            noWicketsYet: false,
            wickets: match.wickets,
          }

      break
    }

    case 'last_delivery': {
      const ball = await prisma.ball.findFirst({
        where: { matchId },
        orderBy: { seq: 'desc' },
        select: {
          innings: true,
          overNumber: true,
          seq: true,
          striker: true,
          bowler: true,
          batterRuns: true,
          extraRuns: true,
          totalRuns: true,
          extraType: true,
          isWicket: true,
          wicketType: true,
          dismissedBatter: true,
        },
      })

      facts = ball
        ? {
            ...ball,
            description: ball.isWicket
              ? `Wicket: ${ball.dismissedBatter ?? 'a batter'} dismissed by ${ball.bowler} in over ${ball.overNumber}.`
              : `${ball.bowler} to ${ball.striker}: ${ball.totalRuns} run(s) (${ball.batterRuns} batter runs, ${ball.extraRuns} extras) in over ${ball.overNumber}.`,
          }
        : {}

      break
    }

    case 'player_score': {
      const player = classified.player!

      const rows = await prisma.$queryRaw<
        Array<{ runs: number; ballsFaced: number }>
      >`
        SELECT
          COALESCE(SUM("batterRuns"), 0)::int AS runs,
          COUNT(*) FILTER (
            WHERE "isLegalDelivery" = true
              AND "extraType" <> 'WIDE'
          )::int AS "ballsFaced"
        FROM "Ball"
        WHERE "matchId" = ${matchId}
          AND "innings" = ${match.currentInnings}
          AND "striker" = ${player}
      `

      facts = {
        player,
        runs: rows[0]?.runs ?? 0,
        ballsFaced: rows[0]?.ballsFaced ?? 0,
      }

      break
    }

    case 'partnership': {
      const lastWicket = await prisma.ball.findFirst({
        where: {
          matchId,
          innings: match.currentInnings,
          isWicket: true,
        },
        orderBy: { seq: 'desc' },
        select: { seq: true },
      })

      const lastBall = await prisma.ball.findFirst({
        where: {
          matchId,
          innings: match.currentInnings,
        },
        orderBy: { seq: 'desc' },
        select: {
          striker: true,
          nonStriker: true,
        },
      })

      const aggregate = await prisma.ball.aggregate({
        where: {
          matchId,
          innings: match.currentInnings,
          seq: { gt: lastWicket?.seq ?? 0 },
        },
        _sum: { totalRuns: true },
      })

      facts = {
        batters: lastBall
          ? [lastBall.striker, lastBall.nonStriker]
          : [],
        runs: aggregate._sum.totalRuns ?? 0,
      }

      break
    }

    default:
      facts = {}
  }

  const deterministic = fallbackAnswer(classified.intent, facts)

  let answer = deterministic
  let model = match.aiAskEnabled ? 'verified-facts-fallback' : 'ai-disabled-rule-based'

  // Groq is called only while the shared match-level AI switch is ON.
  // Do not let the LLM override deterministic zero-wicket answers.
  if (match.aiAskEnabled && env.GROQ_CHAT_ASK_API_KEY && facts.noWicketsYet !== true) {
    try {
      answer = await getAiProvider().answerQuestion(question, {
        match: {
          currentInnings: match.currentInnings,
          status: match.status,
        },
        intent: classified.intent,
        facts,
      })

      model = env.GROQ_CHAT_ASK_MODEL
    } catch {
      // Provider failure must not prevent a verified database response.
    }
  }

  return {
    answer,
    model,
    intent: classified.intent,
    supported: true,
  }
}

export async function getInningsSummaries(matchId: string) {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  })

  if (!match) {
    throw new ApiError(404, 'MATCH_NOT_FOUND', 'Match not found')
  }

  const rows = await prisma.$queryRaw<
    Array<{
      id: string
      innings: number
      highlights: unknown
      model: string | null
      createdAt: Date
    }>
  >`
    SELECT
      id,
      innings,
      highlights,
      model,
      "createdAt"
    FROM "InningsSummary"
    WHERE "matchId" = ${matchId}
      AND status = 'COMPLETED'
    ORDER BY innings ASC
  `

  return rows.map((row) => ({
    ...row,
    highlights: Array.isArray(row.highlights)
      ? row.highlights
      : [],
  }))
}
