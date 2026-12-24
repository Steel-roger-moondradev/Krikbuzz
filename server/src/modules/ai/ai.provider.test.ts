import test from 'node:test'
import assert from 'node:assert/strict'

process.env.NODE_ENV = 'test'
process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test'
process.env.DIRECT_URL = 'postgresql://test:test@localhost:5432/test'
process.env.JWT_SECRET = 'test-secret-that-is-at-least-thirty-two-characters-long'
process.env.GROQ_API_KEY = 'test-key'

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
    assert.equal(await provider.generateCommentary('Verified delivery facts'), 'A boundary through cover.')
    assert.equal(await provider.answerQuestion('How many runs?', { runs: 42 }), 'The batter has 42 runs.')
    assert.deepEqual(await provider.summarizeInnings({ runs: 150 }), ['Highlight one', 'Highlight two', 'Highlight three'])
    assert.equal(await provider.moderateChat('Good shot'), 'ALLOW')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('provider retries a transient server error once and then fails', async () => {
  const originalFetch = globalThis.fetch
  let calls = 0
  globalThis.fetch = async () => { calls += 1; return groqResponse('unavailable', 503) }
  try {
    const provider = await getAiProvider()
    await assert.rejects(() => provider.generateCommentary('facts'), /Groq request failed/)
    assert.equal(calls, 2)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('summary provider rejects responses that do not contain exactly three highlights', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => groqResponse('["Only one"]')
  try {
    const provider = await getAiProvider()
    await assert.rejects(() => provider.summarizeInnings({ runs: 10 }), /invalid innings summary/)
  } finally {
    globalThis.fetch = originalFetch
  }
})
