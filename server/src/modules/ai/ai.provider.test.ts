
import test from 'node:test'
import assert from 'node:assert/strict'

process.env.NODE_ENV = 'test'
process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test'
process.env.DIRECT_URL = 'postgresql://test:test@localhost:5432/test'
process.env.JWT_SECRET = 'test-secret-that-is-at-least-thirty-two-characters-long'
process.env.GROQ_CHAT_ASK_API_KEY = 'critical-test-key'
process.env.GROQ_COMMENTARY_SUMMARY_API_KEY = 'optional-test-key'

async function getAiProvider() {
  const provider = await import('./ai.provider.js')
  return provider.getAiProvider()
}

function groqResponse(content: string, status = 200): Response {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

const inningsFacts = {
  innings: 1,
  totalRuns: 156,
  batterRuns: 140,
  wickets: 4,
  deliveries: 120,
  overs: '20.0',
  topBatter: { name: 'Rohit Sharma', runs: 62 },
  leadingWicketTaker: { name: 'Mitchell Starc', wickets: 2 },
}

function assertThreeHighlights(highlights: string[]) {
  assert.equal(highlights.length, 3)
  assert.ok(highlights.every((item) => typeof item === 'string'))
  assert.ok(highlights.every((item) => item.trim().length > 0))
}

test('provider returns structured commentary, answer, summary and moderation results', async () => {
  const originalFetch = globalThis.fetch
  const responses = [
    groqResponse('A boundary through cover.'),
    groqResponse('The batter has 42 runs.'),
    groqResponse('["Highlight one","Highlight two","Highlight three"]'),
    groqResponse('{"decision":"ALLOW"}'),
  ]

  globalThis.fetch = async () => responses.shift() ?? groqResponse('', 500)

  try {
    const provider = await getAiProvider()

    assert.equal(
      await provider.generateCommentary('Verified delivery facts'),
      'A boundary through cover.',
    )

    assert.equal(
      await provider.answerQuestion('How many runs?', { runs: 42 }),
      'The batter has 42 runs.',
    )

    assert.deepEqual(
      await provider.summarizeInnings({ runs: 150 }),
      ['Highlight one', 'Highlight two', 'Highlight three'],
    )

    assert.equal(await provider.moderateChat('Good shot'), 'ALLOW')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('provider retries a transient server error once and then fails', async () => {
  const originalFetch = globalThis.fetch
  let calls = 0

  globalThis.fetch = async () => {
    calls += 1
    return groqResponse('unavailable', 503)
  }

  try {
    const provider = await getAiProvider()

    await assert.rejects(
      () => provider.generateCommentary('facts'),
      /Groq (optional )?request failed/,
    )

    assert.equal(calls, 2)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('summary provider falls back when Groq returns an invalid summary', async () => {
  const originalFetch = globalThis.fetch

  globalThis.fetch = async () => groqResponse('["Only one"]')

  try {
    const provider = await getAiProvider()
    const highlights = await provider.summarizeInnings(inningsFacts)

    assertThreeHighlights(highlights)
    assert.match(highlights[0]!, /156\/4/)
    assert.match(highlights[1]!, /Rohit Sharma.*62 runs/)
    assert.match(highlights[2]!, /Mitchell Starc.*2 wickets/)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('summary falls back to exactly three deterministic highlights when Groq is rate-limited', async () => {
  const originalFetch = globalThis.fetch

  globalThis.fetch = async () =>
    new Response(JSON.stringify({ error: { message: 'rate limited' } }), {
      status: 429,
      headers: { 'Content-Type': 'application/json' },
    })

  try {
    const provider = await getAiProvider()
    const highlights = await provider.summarizeInnings(inningsFacts)

    assertThreeHighlights(highlights)
    assert.match(highlights[0]!, /156\/4/)
    assert.match(highlights[1]!, /Rohit Sharma.*62 runs/)
    assert.match(highlights[2]!, /Mitchell Starc.*2 wickets/)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('summary fallback does not require a valid Groq API key', async () => {
  const originalFetch = globalThis.fetch
  const originalKey = process.env.GROQ_COMMENTARY_SUMMARY_API_KEY

  process.env.GROQ_COMMENTARY_SUMMARY_API_KEY = ''

  globalThis.fetch = async () => {
    throw new Error('Groq should not be called without an API key')
  }

  try {
    const provider = await getAiProvider()
    const highlights = await provider.summarizeInnings(inningsFacts)

    assertThreeHighlights(highlights)
    assert.match(highlights[0]!, /156\/4/)
  } finally {
    globalThis.fetch = originalFetch
    process.env.GROQ_COMMENTARY_SUMMARY_API_KEY = originalKey
  }
})
