import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

type Engine = EngineInterface

import type { Reading } from '../types'
import { color, crossed90, current, notices, reading, summary } from './meter.ts'

const weekly = atom({ plugin: 'weekly-usage-meter', key: 'weekly' } as const, null)
const isHidden = atom({ plugin: 'weekly-usage-meter', key: 'isHidden' } as const, false)
const STORE_KEY = 'lastWeekly'
const SENT_KEY = 'sentNotices'

// Shows each early warning once, remembered across sessions.
async function warn($: Engine, r: Reading, now: number) {
  const due = notices(r, now)
  if (!due.length) return
  const saved = await $.store.get(SENT_KEY)
  const sent: string[] = Array.isArray(saved) ? saved : []
  const fresh = due.filter(n => !sent.includes(n.key))
  if (!fresh.length) return
  await $.store.set(SENT_KEY, [...sent, ...fresh.map(n => n.key)].slice(-20))
  for (const n of fresh) $.ui.toast(n.text)
}

// The meter is decoration: a failure here must never stop a session, a reply or the prompt.
async function take($: Engine, limits: unknown) {
  try {
    const now = await $.clock.now()
    // A reply that began before the weekly reset can land after it: its old numbers must not
    // replace a reading of the new week, on screen or in the store.
    const r = current(reading(limits, now), now)
    if (r) {
      const prev = await read($, weekly)
      await update($, weekly, () => r)
      await $.store.set(STORE_KEY, r)
      if (crossed90(prev, r)) $.ui.toast(`Weekly Claude usage is at ${r.percent}%`)
    }
    $.ui.status(summary(await read($, weekly), now))
    if (r) await warn($, r, now)
  } catch {
    // Keep whatever the meter last showed.
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const result = await next(e)
    let limits: unknown
    try {
      const saved = (await $.store.get(STORE_KEY)) as Reading | undefined
      if (saved && typeof saved.percent === 'number' && !(await read($, weekly))) {
        await update($, weekly, () => saved)
      }
      limits = (await $.session.usage())?.rateLimits
    } catch {
      // No saved or live reading; the meter shows "no reading yet".
    }
    await take($, limits)
    return result
  })

  on('session.measure', async ($, e, next) => {
    if (e.changed?.includes('rateLimits')) await take($, e.rateLimits)
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    let now: number
    let r: Reading | null
    try {
      if (await read($, isHidden)) return next(e)
      now = await $.clock.now()
      r = current(await read($, weekly), now)
    } catch {
      return next(e)
    }
    const { Box, Button, Text } = $.ui.resolve(e)
    return (
      <Box>
        <Text color={r ? color(r.percent) : undefined} dimColor={!r}>
          {summary(r, now)}{' '}
        </Text>
        <Button key="hide" label="Hide" onPress={() => update($, isHidden, () => true)} />
      </Box>
    )
  })
}
