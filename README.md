# Weekly Usage Meter

A small Claude Code mod that shows how much of your weekly Claude limit you've used, as a meter that fills up.

- A bar above the prompt and in the status line: `Week ████████████░░░░░░░░ 59% · resets in 5d 22h`
- Green under 75%, yellow from 75%, red from 90%, plus a one-time toast when you cross 90%.
- After the first quarter of the week it shows where you're heading: `on pace for 71%`, or `runs out about Fri, 3 PM`.
- Warns once a week when you're on track to run out early or reach 60% before Thursday, again at 80%, and once per 5-hour window at 70% (it shows on the bar from 50%).
- Reads the real `seven_day` rate-limit window Claude reports after each reply, so it's live on a Pro/Max subscription.
- Keeps the last reading between sessions until the weekly reset, then shows "no reading yet" until Claude reports the new week.
- Counts down to the reset (Sunday 7 PM Central if the API gives no reset time).

## Install

```
/plugin marketplace add simscooper14-droid/claude-weekly-usage-meter
/plugin install weekly-usage-meter@claude-weekly-usage-meter
```

## Tests

`node --test test/*.test.mjs` checks the date and text logic in `hooks/meter.ts` and replays sample weeks through it (Node 22.18 or newer). `claude plugin test .` loads the mod itself. CI runs both.
