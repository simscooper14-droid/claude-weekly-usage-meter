export type Window = { percent: number; resetsAt?: string | number }
export type Reading = Window & { seenAt: number; fiveHour?: Window }

declare module 'claude-code' {
  interface PluginState {
    'weekly-usage-meter': { weekly: Reading | null; isHidden: boolean }
  }
}
