// Run: node --test test/*.test.mjs   (Node 22.18 or newer)
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { crossed90, current, nextSundayReset, summary } from '../hooks/meter.ts'

const at = text => Date.parse(text)

test('fallback reset is the next Sunday 7 PM Central', () => {
  assert.equal(nextSundayReset(at('2026-12-23T18:00:00Z')), at('2026-12-28T01:00:00Z'))
  assert.equal(nextSundayReset(at('2026-12-28T00:59:00Z')), at('2026-12-28T01:00:00Z'))
  assert.equal(nextSundayReset(at('2026-12-28T01:00:00Z')), at('2027-01-04T01:00:00Z'))
})

test('fallback reset is right across both clock changes', () => {
  assert.equal(nextSundayReset(at('2026-10-31T18:00:00Z')), at('2026-11-02T01:00:00Z'))
  assert.equal(nextSundayReset(at('2027-03-13T18:00:00Z')), at('2027-03-15T00:00:00Z'))
})

test('a reading shows its percent until its reset, then is dropped', () => {
  const r = { percent: 95, resetsAt: '2026-12-28T01:00:00Z', seenAt: at('2026-12-27T22:00:00Z') }
  assert.match(summary(r, at('2026-12-27T23:00:00Z')), /95% · resets in 2h 0m$/)
  assert.match(summary(r, at('2026-12-28T02:00:00Z')), /no reading yet · resets in 6d 23h$/)
})

test('a reading with no reset time expires at the Sunday after it was seen', () => {
  const r = { percent: 40, seenAt: at('2026-12-23T18:00:00Z') }
  assert.equal(current(r, at('2026-12-27T18:00:00Z')), r)
  assert.match(summary(r, at('2026-12-27T18:00:00Z')), /40% \(last seen\)/)
  assert.equal(current(r, at('2026-12-28T02:00:00Z')), null)
})

test('the 90% notice fires once a week', () => {
  const week1 = percent => ({ percent, resetsAt: '2026-12-28T01:00:00Z', seenAt: at('2026-12-26T00:00:00Z') })
  const week2 = percent => ({ percent, resetsAt: '2027-01-04T01:00:00Z', seenAt: at('2027-01-02T00:00:00Z') })
  assert.equal(crossed90(week1(89), week1(90)), true)
  assert.equal(crossed90(week1(90), week1(95)), false)
  assert.equal(crossed90(week1(95), week2(92)), true)
  assert.equal(crossed90(null, week1(50)), false)
})
