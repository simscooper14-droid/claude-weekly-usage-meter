// Run: node --test test/*.test.mjs   (Node 22.18 or newer)
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { crossed90, current, nextSundayReset, notices, pace, reading, summary } from '../hooks/meter.ts'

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

test('a session with no rate limits gives no reading instead of crashing', () => {
  const now = at('2026-12-23T18:00:00Z')
  assert.equal(reading(undefined, now), null)
  assert.equal(reading(null, now), null)
  assert.equal(reading([], now), null)
  assert.equal(reading([{ kind: 'five_hour', percentUsed: 12 }], now), null)
  assert.equal(reading([null, { kind: 'seven_day' }], now), null)
  assert.equal(reading([{ kind: 'seven_day', percentUsed: 'lots' }], now), null)
})

test('the seven-day limit becomes a rounded reading', () => {
  const now = at('2026-12-23T18:00:00Z')
  const limits = [{ kind: 'five_hour', percentUsed: 3 }, { kind: 'seven_day', percentUsed: 58.6, resetsAt: '2026-12-28T01:00:00Z' }]
  assert.deepEqual(reading(limits, now), { percent: 59, resetsAt: '2026-12-28T01:00:00Z', seenAt: now })
  assert.deepEqual(reading([{ kind: 'seven_day', percentUsed: 0 }], now), { percent: 0, resetsAt: undefined, seenAt: now })
})

test('a reset time given as a number of seconds or milliseconds is honoured', () => {
  // Tuesday reset, so the Sunday fallback would give a different answer.
  const reset = at('2026-12-30T01:00:00Z')
  const seenAt = at('2026-12-26T00:00:00Z')
  for (const resetsAt of [reset / 1000, reset]) {
    const r = { percent: 40, resetsAt, seenAt }
    assert.match(summary(r, at('2026-12-29T23:00:00Z')), /40% \(last seen\) · resets in 2h 0m$/)
    assert.equal(current(r, at('2026-12-30T02:00:00Z')), null)
  }
})

const RESET = '2026-12-28T01:00:00Z'
const hoursLeft = h => at(RESET) - h * 3600_000
const seenWith = (percent, h) => ({ percent, resetsAt: RESET, seenAt: hoursLeft(h) })
const keys = (percent, h) => notices(seenWith(percent, h), hoursLeft(h)).map(n => n.key.split(':')[0])

test('no projection in the first quarter of the week', () => {
  assert.equal(pace(seenWith(40, 127)), null)
  assert.equal(pace(seenWith(40, 84)).projected, 80)
})

test('a stale reading keeps the projection it had when taken', () => {
  assert.match(summary(seenWith(30, 84), hoursLeft(60)), /on pace for 60%$/)
})

test('warnings fire only past their thresholds', () => {
  assert.deepEqual(keys(56, 84), ['out'])
  assert.deepEqual(keys(54, 84), [])
  assert.deepEqual(keys(55, 48), ['spare48'])
  assert.deepEqual(keys(56, 48), [])
  assert.deepEqual(keys(70, 24), ['spare24'])
  assert.deepEqual(keys(71, 24), [])
  assert.deepEqual(keys(30, 49), [])
  assert.deepEqual(keys(92, 84), [])
})

test('odd percents are ignored or clamped, and late nudges stay quiet', async () => {
  const m = await import('../hooks/meter.ts')
  const now = Date.parse('2026-12-27T18:00:00-06:00')
  const limits = (percentUsed, resetsAt) => [{ kind: 'seven_day', percentUsed, resetsAt }]
  for (const odd of ['', [], null]) assert.equal(m.reading(limits(odd), now), null)
  assert.equal(m.reading(limits(-5), now).percent, 0)
  assert.equal(m.reading(limits(250), now).percent, 100)
  const soon = new Date(now + 3 * 60_000).toISOString()
  assert.deepEqual(m.notices(m.reading(limits(40, soon), now), now), [])
  const past = new Date(now - 60_000).toISOString()
  assert.equal(m.crossed90(null, m.reading(limits(95, past), now)), false)
})

test('a reset time too far off to be real is not trusted', () => {
  const now = at('2026-12-24T18:00:00Z')
  const weekly = resetsAt => reading([{ kind: 'seven_day', percentUsed: 50, resetsAt }], now)
  // The reading must still expire at the Sunday reset instead of staying on the meter for good.
  for (const far of ['2099-01-01T00:00:00Z', 9e15, Infinity]) {
    assert.match(summary(weekly(far), now), /50% · resets in 3d 7h/)
    assert.equal(current(weekly(far), at('2026-12-28T02:00:00Z')), null)
  }
  const withFive = resetsAt => reading([{ kind: 'seven_day', percentUsed: 50, resetsAt: RESET }, { kind: 'five_hour', percentUsed: 90, resetsAt }], now)
  for (const far of ['2099-01-01T00:00:00Z', 9e15, Infinity]) {
    assert.deepEqual(notices(withFive(far), now), [])
    assert.doesNotMatch(summary(withFive(far), now), /5-hour/)
  }
  assert.match(summary(withFive('2026-12-24T20:00:00Z'), now), /5-hour 90%$/)
})

test('a damaged saved reading shows as no reading, never as NaN or 250%', () => {
  const now = at('2026-12-24T18:00:00Z')
  const saved = extra => ({ percent: 50, resetsAt: RESET, seenAt: now - 3600_000, ...extra })
  assert.match(summary(saved({}), now), /50%/)
  for (const bad of [{ percent: NaN }, { percent: 250 }, { percent: -5 }, { percent: '50%' }, { seenAt: 'x' }, { seenAt: undefined }]) {
    assert.equal(current(saved(bad), now), null)
    assert.match(summary(saved(bad), now), /no reading yet/)
    assert.equal(crossed90(saved({ percent: 80 }), saved({ percent: 95, ...bad })), false)
  }
})
