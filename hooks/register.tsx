import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, SessionRateLimit } from 'claude-code'

type Engine = EngineInterface

import type { Reading } from '../types'
import { color, crossed90, current, summary } from './meter.ts'

const weekly = atom({ plugin: 'weekly-usage-meter', key: 'weekly' } as const, null)
const isHidden = atom({ plugin: 'weekly-usage-meter', key: 'isHidden' } as const, false)
const STORE_KEY = 'lastWeekly'

async function take($: Engine, limits: SessionRateLimit[]) {
  const seven = limits.find(l => l.kind === 'seven_day')
  const now = await $.clock.now()
  if (seven) {
    const r: Reading = { percent: Math.round(seven.percentUsed), resetsAt: seven.resetsAt, seenAt: now }
    const prev = await read($, weekly)
    await update($, weekly, () => r)
    await $.store.set(STORE_KEY, r)
    if (crossed90(prev, r)) $.ui.toast(`Weekly Claude usage is at ${r.percent}%`)
  }
  $.ui.status(summary(await read($, weekly), now))
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const result = await next(e)
    const saved = (await $.store.get(STORE_KEY)) as Reading | undefined
    if (saved && typeof saved.percent === 'number' && !(await read($, weekly))) {
      await update($, weekly, () => saved)
    }
    await take($, (await $.session.usage()).rateLimits)
    return result
  })

  on('session.measure', async ($, e, next) => {
    if (e.changed.includes('rateLimits')) await take($, e.rateLimits)
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey || (await read($, isHidden))) return next(e)
    const now = await $.clock.now()
    const r = current(await read($, weekly), now)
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
