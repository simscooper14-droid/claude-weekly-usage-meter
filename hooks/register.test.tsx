import { expect, test } from 'claude-code/testing'

// Thursday 2026-12-24 12:00 UTC, with the next weekly reset on Sunday.
const NOW = Date.parse('2026-12-24T12:00:00Z')
const HOUR = 3600_000
const NEXT_RESET = '2026-12-28T01:00:00Z'
const LAST_RESET = '2026-12-21T01:00:00Z'

const BAND = {
  plugin: 'weekly-usage-meter',
  component: 'AbovePrompt',
  surface: 'terminal',
  props: { hasSurvey: false },
} as const

const seven = (percentUsed: number) => ({ kind: 'seven_day' as const, percentUsed, resetsAt: NEXT_RESET })

// Stands for the engine under the mod, and records what the mod sends to it.
function engine(on: any, opts: { saved?: unknown; limits?: unknown[] } = {}) {
  const seen = { toasts: [] as string[], statuses: [] as string[], stored: [] as string[] }
  on('clock.now', () => ({ value: NOW }))
  const kept: Record<string, unknown> = { lastWeekly: opts.saved }
  on('store.get', (_: any, e: any) => ({ value: kept[e.key] }))
  on('store.set', (_: any, e: any) => {
    kept[e.key] = e.value
    if (e.key === 'lastWeekly') seen.stored.push(JSON.stringify(e))
    return { value: undefined }
  })
  on('session.usage', () => ({ value: { rateLimits: opts.limits ?? [] } }))
  on('ui.toast', (_: any, e: unknown) => {
    seen.toasts.push(JSON.stringify(e))
    return { value: undefined }
  })
  on('ui.status', (_: any, e: unknown) => {
    seen.statuses.push(JSON.stringify(e))
    return { value: undefined }
  })
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('session.measure', (_: any, e: any) => ({ changed: e.changed }))
  on('ui.render', ($: any, e: any) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  return seen
}

const start = ($: any) => $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
const measure = ($: any, limits: unknown[]) => $.session.measure({ changed: ['rateLimits'], rateLimits: limits })

async function bandText($: any) {
  const ui = await $.ui.mount(BAND)
  const text = (await ui.find({ type: 'Text' }))?.text
  await ui.unmount()
  return text as string
}

test('a saved reading from this week is restored without a toast', async ($, on) => {
  const seen = engine(on, { saved: { percent: 93, resetsAt: NEXT_RESET, seenAt: NOW - HOUR } })
  await start($)

  expect(await bandText($)).toContain('93%')
  expect(seen.statuses.at(-1)).toContain('93%')
  expect(seen.toasts.length).toEqual(0)
})

test('a saved reading from before the reset shows no old number', async ($, on) => {
  const seen = engine(on, { saved: { percent: 93, resetsAt: LAST_RESET, seenAt: NOW - 100 * HOUR } })
  await start($)

  const text = await bandText($)
  expect(text).toContain('no reading yet')
  expect(text).not.toContain('93%')
  expect(seen.statuses.at(-1)).toContain('no reading yet')
  expect(seen.statuses.at(-1)).not.toContain('93%')
})

test('a saved reading with no reset time expires at Sunday 7 PM Central', async ($, on) => {
  engine(on, { saved: { percent: 93, seenAt: NOW - 100 * HOUR } })
  await start($)

  expect(await bandText($)).toContain('no reading yet')
})

test('the 90% toast fires once as usage climbs', async ($, on) => {
  const seen = engine(on)
  await start($)

  const at90 = () => seen.toasts.filter(t => t.includes('usage is at'))
  await measure($, [seven(89)])
  expect(at90().length).toEqual(0)

  await measure($, [seven(91)])
  await measure($, [seven(95)])
  expect(at90().length).toEqual(1)
  expect(at90()[0]).toContain('91%')
})

test('a new session does not repeat the toast for a restored reading', async ($, on) => {
  const seen = engine(on, {
    saved: { percent: 92, resetsAt: NEXT_RESET, seenAt: NOW - HOUR },
    limits: [seven(94)],
  })
  await start($)

  expect(await bandText($)).toContain('94%')
  expect(seen.toasts.length).toEqual(0)
})

test('last week being over 90% does not silence this week', async ($, on) => {
  const seen = engine(on, {
    saved: { percent: 97, resetsAt: LAST_RESET, seenAt: NOW - 100 * HOUR },
    limits: [seven(90)],
  })
  await start($)

  expect(seen.toasts.length).toEqual(1)
})

test('Hide removes the meter and leaves the engine drawing', async ($, on) => {
  engine(on, { limits: [seven(50)] })
  await start($)
  const ui = await $.ui.mount(BAND)
  expect((await ui.find({ type: 'Text' }))?.text).toContain('50%')

  await ui.press({ key: 'hide' })

  expect(await ui.find({ type: 'Button' })).toBeUndefined()
  expect((await ui.find({ type: 'Text' }))?.text).toBe('engine')
  await ui.unmount()
})

test('with no seven_day limit nothing is saved or toasted', async ($, on) => {
  const seen = engine(on, { limits: [{ kind: 'five_hour', percentUsed: 99 }] })
  await start($)
  await measure($, [{ kind: 'five_hour', percentUsed: 100 }])

  expect(await bandText($)).toContain('no reading yet')
  expect(seen.stored.length).toEqual(0)
  expect(seen.toasts.length).toEqual(0)
})

test('a measure without seven_day keeps the last weekly reading', async ($, on) => {
  const seen = engine(on, { limits: [seven(60)] })
  await start($)
  await measure($, [{ kind: 'five_hour', percentUsed: 10 }])

  expect(await bandText($)).toContain('60%')
  expect(seen.statuses.at(-1)).toContain('60%')
  expect(seen.stored.length).toEqual(1)
})

test('running ahead of pace warns once, then the 90% toast still comes', async ($, on) => {
  const seen = engine(on)
  await start($)

  await measure($, [seven(80)])
  await measure($, [seven(82)])
  expect(seen.toasts.length).toEqual(1)
  expect(seen.toasts[0]).toContain('runs out')
  expect(await bandText($)).toContain('runs out about')

  await measure($, [seven(91)])
  expect(seen.toasts.length).toEqual(2)
})

test('a busy 5-hour window shows on the meter and warns once', async ($, on) => {
  const seen = engine(on)
  await start($)
  const five = { kind: 'five_hour' as const, percentUsed: 85, resetsAt: '2026-12-24T14:00:00Z' }

  await measure($, [seven(20), five])
  await measure($, [seven(21), five])

  expect(await bandText($)).toContain('5-hour 85%')
  expect(seen.toasts.length).toEqual(1)
  expect(seen.toasts[0]).toContain('5-hour')
})

test('a late reply with last week\'s numbers does not replace the new week', async ($, on) => {
  const seen = engine(on, { limits: [seven(2)] })
  await start($)
  await measure($, [{ kind: 'seven_day', percentUsed: 95, resetsAt: LAST_RESET }])

  expect(await bandText($)).toContain('2%')
  expect(seen.statuses.at(-1)).toContain('2%')
  expect(seen.stored.length).toEqual(1)
  expect(seen.toasts.length).toEqual(0)
})
