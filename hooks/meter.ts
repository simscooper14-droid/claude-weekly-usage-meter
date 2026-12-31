// The meter's date and text logic, kept free of the Claude engine so plain Node can test it.
import type { Reading, Window } from '../types'

const WIDTH = 20
const HOUR = 3600_000
const WEEK = 168 * HOUR

function chicagoOffset(now: number): number {
  try {
    const name = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', timeZoneName: 'short' })
      .formatToParts(new Date(now)).find(p => p.type === 'timeZoneName')?.value
    return name === 'CDT' ? -5 : -6
  } catch {
    return -6
  }
}

// Fallback reset: Sunday 7 PM America/Chicago (used only when the API gives no resetsAt).
export function nextSundayReset(now: number): number {
  const local = new Date(now + chicagoOffset(now) * HOUR)
  const target = new Date(local)
  target.setUTCHours(19, 0, 0, 0)
  target.setUTCDate(local.getUTCDate() + ((7 - local.getUTCDay()) % 7))
  if (target.getTime() <= local.getTime()) target.setUTCDate(target.getUTCDate() + 7)
  // Use the offset on the reset day itself: the clocks may change before then.
  return target.getTime() - chicagoOffset(target.getTime() + 6 * HOUR) * HOUR
}

// The reported reset as epoch milliseconds: an ISO string, or a number in seconds or milliseconds.
function resetTime(value: unknown): number {
  if (typeof value === 'number') return value < 1e11 ? value * 1000 : value
  return typeof value === 'string' ? Date.parse(value) : NaN
}

// A reported reset further off than its window is long is a bad value: trusting it would
// keep an old percent on the meter for good. The weekly one then falls back to Sunday.
function resetOf(r: Reading): number {
  const t = resetTime(r.resetsAt)
  return t && t - r.seenAt <= WEEK + 24 * HOUR ? t : nextSundayReset(r.seenAt)
}

// When the kept 5-hour window resets, or NaN when that is unknown or not believable.
function fiveReset(r: Reading): number {
  const t = resetTime(r.fiveHour?.resetsAt)
  return t - r.seenAt <= 6 * HOUR ? t : NaN
}

function windowOf(limits: unknown[], kind: string): Window | null {
  const found = limits.find(l => (l as any)?.kind === kind) as any
  const used = found?.percentUsed
  // An empty string or list would otherwise read as 0%.
  const n = typeof used === 'number' || (typeof used === 'string' && used.trim()) ? Number(used) : NaN
  return Number.isFinite(n) ? { percent: Math.max(0, Math.min(100, Math.round(n))), resetsAt: found.resetsAt ?? undefined } : null
}

// The weekly reading in a list of rate limits, or null when there is none to trust
// (no list at all, no seven-day window, or a percent that is not a number).
export function reading(limits: unknown, now: number): Reading | null {
  if (!Array.isArray(limits)) return null
  const seven = windowOf(limits, 'seven_day')
  if (!seven) return null
  const r: Reading = { ...seven, seenAt: now }
  // The 5-hour window is only worth keeping once it is half used.
  const five = windowOf(limits, 'five_hour')
  if (five && five.percent >= 50) r.fiveHour = five
  return r
}

// A reading from before the weekly reset says nothing about the new week.
// So does a saved reading that is damaged: no time, or a percent that is not 0 to 100.
export function current(r: Reading | null, now: number): Reading | null {
  if (!r || !Number.isFinite(r.seenAt) || !(r.percent >= 0 && r.percent <= 100)) return null
  return resetOf(r) > now ? r : null
}

function untilText(ms: number): string {
  const h = Math.floor(ms / HOUR)
  const d = Math.floor(h / 24)
  return d > 0 ? `resets in ${d}d ${h % 24}h` : `resets in ${h}h ${Math.floor((ms % HOUR) / 60_000)}m`
}

function bar(percent: number): string {
  const filled = Math.max(0, Math.min(WIDTH, Math.round((percent / 100) * WIDTH)))
  return '█'.repeat(filled) + '░'.repeat(WIDTH - filled)
}

export function color(percent: number): string {
  return percent >= 90 ? 'red' : percent >= 75 ? 'yellow' : 'green'
}

// Where the week is heading if usage keeps its average rate, measured when the reading was taken.
// Null in the first quarter of the week, when a few heavy hours would swing it wildly.
export function pace(r: Reading): { projected: number; runsOutAt: number } | null {
  const start = resetOf(r) - WEEK
  const gone = r.seenAt - start
  if (gone < WEEK / 4 || gone > WEEK || r.percent <= 0) return null
  return { projected: Math.round((r.percent * WEEK) / gone), runsOutAt: start + (gone * 100) / r.percent }
}

const runningOut = (r: Reading) => r.percent >= 25 && r.percent < 100 && (pace(r)?.projected ?? 0) >= 110

function when(ms: number): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', weekday: 'short', hour: 'numeric' })
    .format(new Date(ms))
}

// The pace part of the meter line. Left out in the last 12 hours, when it says nothing new.
function paceText(r: Reading, now: number): string {
  const p = pace(r)
  if (!p || r.percent >= 100 || resetOf(r) - now < 12 * HOUR) return ''
  // A time that has already passed says nothing.
  if (runningOut(r) && p.runsOutAt <= now) return ''
  return runningOut(r) ? ` · runs out about ${when(p.runsOutAt)}` : ` · on pace for ${p.projected}%`
}

function fiveHourText(r: Reading, now: number): string {
  const five = r.fiveHour
  return five && fiveReset(r) > now ? ` · 5-hour ${five.percent}%` : ''
}

// Early warnings that are due for a fresh reading. Each has a key so it is shown only once.
export function notices(r: Reading, now: number): { key: string; text: string }[] {
  if (!current(r, now)) return []
  const week = Math.round(resetOf(r) / HOUR)
  const due: { key: string; text: string }[] = []
  // The weekly stop lines: tell once at 60% before Thursday or when it will run out, and again at 80%.
  // From 90% the crossing toast in register.tsx covers it.
  const out = runningOut(r) ? when(pace(r)!.runsOutAt) : ''
  if (r.percent >= 80 && r.percent < 90) {
    const soon = out ? `, runs out about ${out}` : ''
    due.push({ key: `line80:${week}`, text: `Weekly Claude limit: ${r.percent}% used${soon}. Run only what you need before the reset` })
  } else if (r.percent < 80) {
    // 77 hours after a Sunday 7 PM reset is the start of Thursday, Central time.
    const early = r.percent >= 60 && r.seenAt - (resetOf(r) - WEEK) < 77 * HOUR
    if (out) due.push({ key: `out:${week}`, text: `At this rate the weekly Claude limit runs out about ${out} (${r.percent}% used)` })
    else if (early) due.push({ key: `out:${week}`, text: `Weekly Claude limit is already at ${r.percent}% before Thursday. Big new jobs can wait for next week` })
  }
  const five = r.fiveHour
  const fiveEnds = fiveReset(r)
  if (five && five.percent >= 70 && fiveEnds > now) {
    due.push({ key: `five:${Math.round(fiveEnds / HOUR)}`, text: `5-hour Claude limit is at ${five.percent}%, ${untilText(fiveEnds - now)}` })
  }
  return due
}

export function summary(reading: Reading | null, now: number): string {
  const r = current(reading, now)
  if (!r) return `Week ${bar(0)} no reading yet · ${untilText(nextSundayReset(now) - now)}`
  const stale = now - r.seenAt > 6 * HOUR ? ' (last seen)' : ''
  return `Week ${bar(r.percent)} ${r.percent}%${stale} · ${untilText(resetOf(r) - now)}${paceText(r, now)}${fiveHourText(r, now)}`
}

export function crossed90(before: Reading | null, after: Reading): boolean {
  return !!current(after, after.seenAt) && (current(before, after.seenAt)?.percent ?? 0) < 90 && after.percent >= 90
}
