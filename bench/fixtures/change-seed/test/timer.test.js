import test from 'node:test'
import assert from 'node:assert/strict'
import { createTimer, start, pause, reset, tick, isFinished, formatTime } from '../timer.js'

test('createTimer: varsayılan 25 dakika, durmuş', () => {
  const s = createTimer()
  assert.equal(s.remaining, 1500)
  assert.equal(s.running, false)
})

test('tick: yalnız çalışırken bir saniye azaltır', () => {
  assert.equal(tick(createTimer()).remaining, 1500)
  assert.equal(tick(start(createTimer())).remaining, 1499)
})

test('tick: süre bitince durur', () => {
  let s = start(createTimer(1))
  for (let i = 0; i < 65; i++) s = tick(s)
  assert.equal(s.remaining, 0)
  assert.equal(s.running, false)
  assert.ok(isFinished(s))
})

test('pause ve reset', () => {
  const s = tick(start(createTimer()))
  assert.equal(pause(s).running, false)
  assert.equal(reset(s).remaining, 1500)
})

test('formatTime', () => {
  assert.equal(formatTime(1500), '25:00')
  assert.equal(formatTime(1445), '24:05')
  assert.equal(formatTime(59), '00:59')
})
