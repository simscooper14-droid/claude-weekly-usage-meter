// Replays Pro-size weeks through the meter and checks each against the stop lines:
// weekly 60% before Thursday, 80% and 90%, and 70% of the 5-hour window.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { crossed90, current, notices, reading, summary } from '../hooks/meter.ts'

const HOUR = 3600_000
const DAY = { sun: -5, mon: 17, tue: 41, wed: 65, thu: 89, fri: 113, sat: 137, sun2: 161 } // noon Central, in hours from the Sunday 7 PM reset
const WEEK_A = '2027-01-18T01:00:00Z' // first full Pro week ends Sunday Jan 17, 7 PM Central
const WEEK_B = '2027-01-25T01:00:00Z'
const MIXED = '2027-01-11T01:00:00Z' // Jan 3 to 10: starts on Max, ends on Pro

// Does what register.tsx does with each reply: keep the newest believable reading, raise the
// 90% toast on crossing, show each other warning once per key.
function replay() {
  const sent = new Set()
  let kept = null
  return (resetsAt, hour, week, five) => {
    const now = Date.parse(resetsAt) - 168 * HOUR + hour * HOUR
    const limits = []
    if (week !== undefined) limits.push({ kind: 'seven_day', percentUsed: week, resetsAt })
    if (five) limits.push({ kind: 'five_hour', percentUsed: five[0], resetsAt: new Date(now + five[1] * HOUR).toISOString() })
    const r = current(reading(limits, now), now)
    const toasts = []
    if (r) {
      if (crossed90(kept, r)) toasts.push('90')
      kept = r
      for (const n of notices(r, now)) {
        if (sent.has(n.key)) continue
        sent.add(n.key)
        toasts.push(n.key.split(':')[0])
      }
    }
    return { toasts, line: summary(kept, now), text: r ? notices(r, now).map(n => n.text).join(' | ') : '' }
  }
}
const run = (resetsAt, steps) => {
  const send = replay()
  return steps.map(([hour, week, five]) => send(resetsAt, hour, week, five))
}
const toasts = out => out.map(o => o.toasts.join('+'))

test('a quiet 45% week raises nothing', () => {
  const out = run(WEEK_A, [[DAY.mon, 8], [DAY.tue, 15], [DAY.wed, 22], [DAY.thu, 28], [DAY.fri, 34], [DAY.sat, 40], [DAY.sun2, 45]])
  assert.deepEqual(toasts(out), ['', '', '', '', '', '', ''])
  assert.match(out.at(-1).line, /45% · resets in 7h 0m$/)
})

test('62% by Wednesday warns once', () => {
  const out = run(WEEK_A, [[DAY.mon, 20], [DAY.tue, 40], [DAY.wed, 62], [DAY.wed + 3, 63]])
  assert.deepEqual(toasts(out), ['', '', 'out', ''])
  assert.match(out[2].line, /62% .* runs out about Fri/)
})

test('60% on Monday or Tuesday, too early for a pace, still warns once', () => {
  const out = run(WEEK_A, [[DAY.mon, 59], [DAY.mon + 2, 62], [DAY.tue, 66], [DAY.wed, 70]])
  assert.deepEqual(toasts(out), ['', 'out', '', ''])
  assert.match(out[1].text, /62% before Thursday/)
})

test('60% from Thursday on is not early', () => {
  assert.deepEqual(toasts(run(WEEK_A, [[93, 60]])), [''])
  assert.deepEqual(toasts(run(WEEK_A, [[DAY.sat, 62]])), [''])
})

test('81% by Friday warns at the 80% line, even after an earlier pace warning', () => {
  const out = run(WEEK_A, [[DAY.wed, 62], [DAY.thu, 70], [DAY.fri, 81], [DAY.fri + 2, 83]])
  assert.deepEqual(toasts(out), ['out', '', 'line80', ''])
  assert.match(out[2].text, /81%.*only what you need before the reset/i)
})

test('81% late on Friday, on pace to just about fit, still warns', () => {
  const out = run(WEEK_A, [[DAY.thu, 55], [DAY.fri + 12, 81]])
  assert.deepEqual(toasts(out), ['', 'line80'])
  assert.doesNotMatch(out[1].text, /runs out/)
})

test('93% raises the 90% toast and nothing stacked on it', () => {
  assert.deepEqual(toasts(run(WEEK_A, [[DAY.sat, 93], [DAY.sat + 1, 95]])), ['90', ''])
  assert.deepEqual(toasts(run(WEEK_A, [[DAY.fri, 81], [DAY.sat, 93]])), ['line80', '90'])
})

test('the 5-hour window warns at 70%, once for each window', () => {
  const out = run(WEEK_A, [
    [DAY.mon - 3, 5, [69, 4]], [DAY.mon - 2, 6, [72, 3]], [DAY.mon - 1, 7, [100, 2]],
    [DAY.mon + 6, 9, [74, 4]], [DAY.mon + 7, 10, [88, 3]],
  ])
  assert.deepEqual(toasts(out), ['', 'five', '', 'five', ''])
  assert.match(out[1].line, /5-hour 72%$/)
})

test('a reset mid-session starts clean and warns again the next week', () => {
  const send = replay()
  send(WEEK_A, DAY.sat, 93)
  const fresh = send(WEEK_B, 1, 4)
  assert.deepEqual(fresh.toasts, [])
  assert.match(fresh.line, / 4% · resets in 6d 23h$/)
  const late = send(WEEK_A, 169, 95) // a reply that began before the reset
  assert.deepEqual(late.toasts, [])
  assert.match(late.line, / 4% /)
  assert.deepEqual(send(WEEK_B, DAY.fri, 82).toasts, ['line80'])
})

test('a reply with no weekly reading keeps the last one and warns nothing', () => {
  const out = run(WEEK_A, [[DAY.wed, 30], [DAY.wed + 1], [DAY.wed + 2, undefined, [90, 2]]])
  assert.deepEqual(toasts(out), ['', '', ''])
  assert.match(out[2].line, / 30% /)
  assert.match(run(WEEK_A, [[DAY.mon]])[0].line, /no reading yet/)
})

test('the mixed Jan 3 to 10 week: a jump at the switch warns at once', () => {
  const out = run(MIXED, [[DAY.mon, 3], [DAY.tue, 5], [DAY.wed - 2, 8], [DAY.wed + 3, 66], [DAY.thu, 82]])
  assert.deepEqual(toasts(out), ['', '', '', 'out', 'line80'])
})
