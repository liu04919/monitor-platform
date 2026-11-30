import { createEventBase } from '../common/event'
import type { MonitorContext, MonitorPlugin } from '../types'

interface LayoutShiftEntry extends PerformanceEntry {
  value: number
  hadRecentInput: boolean
}

export const clsPlugin = (): MonitorPlugin => ({
  name: 'performance:cls',
  setup: observerCLS,
})

function observerCLS(ctx: MonitorContext): void {
  if (
    typeof PerformanceObserver === 'undefined' ||
    !PerformanceObserver.supportedEntryTypes?.includes('layout-shift')
  ) {
    return
  }

  let finished = false
  let score = 0
  let session: { start: number; last: number; score: number } | undefined

  function collect(entries: PerformanceEntry[]) {
    for (const { startTime, value, hadRecentInput } of entries as LayoutShiftEntry[]) {
      if (hadRecentInput) continue
      // 相邻位移间隔不足 1 秒，且距窗口首条不足 5 秒时，才合并到当前窗口。
      if (session && startTime - session.last < 1000 && startTime - session.start < 5000) {
        session.last = startTime
        session.score += value
      } else {
        session = { start: startTime, last: startTime, score: value }
      }
      score = Math.max(score, session.score)
    }
  }

  const observer = new PerformanceObserver((list) => {
    if (!finished) collect(list.getEntries())
  })

  function stop() {
    if (finished) return
    finished = true
    observer.disconnect()
  }

  function report() {
    if (finished) return
    // 页面离开时，观察器可能还有尚未触发回调的位移记录。
    collect(observer.takeRecords())
    stop()
    ctx.report({
      ...createEventBase(ctx),
      category: 'performance',
      eventType: 'web_vital',
      payload: { name: 'CLS', value: score, unit: 'score' },
    })
  }

  ctx.addDispose(stop)
  observer.observe({ type: 'layout-shift', buffered: true })
  // 在传输层的退出监听器封批前，将 CLS 放入队列。
  ctx.on(
    document,
    'visibilitychange',
    () => {
      if (document.visibilityState === 'hidden') report()
    },
    { capture: true },
  )
  ctx.on(window, 'pagehide', report, { capture: true, once: true })
}
