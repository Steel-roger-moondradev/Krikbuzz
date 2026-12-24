
const WebSocket = require('ws')

const matchId = 'day3-realtime-test'
const since = Number(process.argv[2] ?? 0)

const ws = new WebSocket(
  `ws://localhost:5000/ws?matchId=${matchId}&since=${since}`,
)

const receivedSequences = []

ws.on('open', () => {
  console.log(`Connected. Reconnecting from sequence: ${since}`)
})

ws.on('message', (raw) => {
  const event = JSON.parse(raw.toString())

  if (event.type === 'snapshot') {
    console.log('SNAPSHOT:', event.match)
  }

  if (event.type === 'ball') {
    receivedSequences.push(event.seq)
    console.log('REPLAYED BALL:', event.seq)
  }

  if (event.type === 'ready') {
    console.log('READY:', event.since)
    console.log('Received sequences:', receivedSequences)
    console.log('Replay verification complete.')
    ws.close()
  }
})

ws.on('error', (error) => {
  console.error('WebSocket error:', error.message)
})

ws.on('close', () => {
  console.log('WebSocket closed')
})
