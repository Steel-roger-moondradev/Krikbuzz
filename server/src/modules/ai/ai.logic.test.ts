import test from 'node:test'
import assert from 'node:assert/strict'
import { classifyIntent } from './ai.logic.js'

test('classifies supported score and rate questions', () => {
  assert.equal(classifyIntent('Who has scored the most runs?').intent, 'highest_scorer')
  assert.equal(classifyIntent('Who has taken the most wickets?').intent, 'most_wickets')
  assert.equal(classifyIntent('What is the current score?').intent, 'current_score')
  assert.equal(classifyIntent('What is the run rate?').intent, 'run_rate')
})

test('classifies delivery, partnership and player score questions', () => {
  assert.equal(classifyIntent('What happened in the last delivery?').intent, 'last_delivery')
  assert.equal(classifyIntent('What is the current partnership?').intent, 'partnership')
  assert.deepEqual(classifyIntent('How many runs has Rohit Sharma scored?', ['Rohit Sharma']), { intent: 'player_score', player: 'Rohit Sharma' })
})

test('refuses questions outside supported match-data intents', () => {
  assert.equal(classifyIntent('Who will win the next World Cup?').intent, 'unknown')
  assert.equal(classifyIntent('Tell me a joke').intent, 'unknown')
})
