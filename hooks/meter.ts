// The meter's date and text logic, kept free of the Claude engine so plain Node can test it.
import type { Reading } from '../types'

const WIDTH = 20
const HOUR = 3600_000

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

function resetOf(r: Reading): number {
  return resetTime(r.resetsAt) || nextSundayReset(r.seenAt)
}

// The weekly reading in a list of rate limits, or null when there is none to trust
// (no list at all, no seven-day window, or a percent that is not a number).
export function reading(limits: unknown, now: number): Reading | null {
  if (!Array.isArray(limits)) return null
  const seven = limits.find(l => l?.kind === 'seven_day')
  const percent = Math.round(Number(seven?.percentUsed ?? NaN))
  if (!Number.isFinite(percent)) return null
  return { percent, resetsAt: seven.resetsAt ?? undefined, seenAt: now }
}

// A reading from before the weekly reset says nothing about the new week.
export function current(r: Reading | null, now: number): Reading | null {
  return r && resetOf(r) > now ? r : null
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

export function summary(reading: Reading | null, now: number): string {
  const r = current(reading, now)
  if (!r) return `Week ${bar(0)} no reading yet · ${untilText(nextSundayReset(now) - now)}`
  const stale = now - r.seenAt > 6 * HOUR ? ' (last seen)' : ''
  return `Week ${bar(r.percent)} ${r.percent}%${stale} · ${untilText(resetOf(r) - now)}`
}

export function crossed90(before: Reading | null, after: Reading): boolean {
  return (current(before, after.seenAt)?.percent ?? 0) < 90 && after.percent >= 90
}
