import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

type Engine = EngineInterface

import type { Reading } from '../types'
import { color, crossed90, current, reading, summary } from './meter.ts'

const weekly = atom({ plugin: 'weekly-usage-meter', key: 'weekly' } as const, null)
const isHidden = atom({ plugin: 'weekly-usage-meter', key: 'isHidden' } as const, false)
const STORE_KEY = 'lastWeekly'

// The meter is decoration: a failure here must never stop a session, a reply or the prompt.
async function take($: Engine, limits: unknown) {
  try {
    const now = await $.clock.now()
    const r = reading(limits, now)
    if (r) {
      const prev = await read($, weekly)
      await update($, weekly, () => r)
      await $.store.set(STORE_KEY, r)
      if (crossed90(prev, r)) $.ui.toast(`Weekly Claude usage is at ${r.percent}%`)
    }
    $.ui.status(summary(await read($, weekly), now))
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
