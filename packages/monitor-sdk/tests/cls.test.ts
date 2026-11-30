import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createMonitor, type Monitor } from '../src/core'
import { clsPlugin, performancePlugins } from '../src/performance'
import type { MonitorEvent } from '../src/types'
import { visible } from './helpers'

const events: MonitorEvent[] = []
vi.mock('../src/transport', () => ({
  ReportTransport: class {
    report(event: MonitorEvent) {
      events.push(event)
    }
    destroy() {}
  },
}))

function shift(startTime: number, value: number, hadRecentInput = false) {
  return { startTime, value, hadRecentInput }
}

type Shift = ReturnType<typeof shift>

class LayoutObserver {
  static supportedEntryTypes = ['layout-shift']
  static instances: LayoutObserver[] = []
  observe = vi.fn()
  disconnect = vi.fn()
  takeRecords = vi.fn((): Shift[] => [])

  constructor(private callback: (list: { getEntries: () => Shift[] }) => void) {
    LayoutObserver.instances.push(this)
  }

  emit(...entries: Shift[]) {
    this.callback({ getEntries: () => entries })
  }
}

let monitor: Monitor | undefined

beforeEach(() => {
  events.length = 0
  LayoutObserver.instances = []
  LayoutObserver.supportedEntryTypes = ['layout-shift']
  vi.stubGlobal('PerformanceObserver', LayoutObserver)
  visible(true)
})

afterEach(() => {
  monitor?.destroy()
  monitor = undefined
  visible(true)
})

function setup() {
  monitor = createMonitor({ plugins: [clsPlugin()] })
  return LayoutObserver.instances[0]
}

it('默认性能插件包含 CLS，并且不支持 layout-shift 时跳过采集', () => {
  expect(performancePlugins()).toContainEqual(clsPlugin())
  LayoutObserver.supportedEntryTypes = []
  setup()
  window.dispatchEvent(new Event('pagehide'))
  expect(LayoutObserver.instances).toHaveLength(0)
  expect(events).toEqual([])
})

it('忽略近期输入，仅取最高窗口分数，并在隐藏时纳入尚未派发的记录', () => {
  const observer = setup()
  expect(observer.observe).toHaveBeenCalledWith({ type: 'layout-shift', buffered: true })
  observer.emit(shift(100, 0.08), shift(600, 0.9, true), shift(1000, 0.07))
  // 恰好相隔 1000ms 时开启新窗口。
  observer.emit(shift(2000, 0.1))
  observer.takeRecords.mockReturnValueOnce([shift(2200, 0.08)])
  expect(events).toEqual([])

  visible(false)
  document.dispatchEvent(new Event('visibilitychange'))
  window.dispatchEvent(new Event('pagehide'))
  expect(events).toHaveLength(1)
  expect(events[0]).toMatchObject({
    category: 'performance',
    eventType: 'web_vital',
    payload: { name: 'CLS', value: expect.closeTo(0.18), unit: 'score' },
  })
  expect(observer.disconnect).toHaveBeenCalledTimes(1)
})

it('相邻位移间隔不足 1 秒时，达到 5 秒仍然开启新窗口', () => {
  const observer = setup()
  observer.emit(...Array.from({ length: 7 }, (_, index) => shift(index * 800, 0.125)))
  observer.emit(shift(5000, 0.5))
  window.dispatchEvent(new Event('pagehide'))
  expect(events[0].payload).toHaveProperty('value', 0.875)
})

it('页面没有意外位移时上报零分，销毁后忽略新的位移和退出通知', () => {
  let observer = setup()
  observer.emit(shift(100, 0.5, true))
  window.dispatchEvent(new Event('pagehide'))
  expect(events[0].payload).toMatchObject({ name: 'CLS', value: 0, unit: 'score' })
  monitor?.destroy()

  monitor = createMonitor({ plugins: [clsPlugin()] })
  observer = LayoutObserver.instances[1]
  monitor.destroy()
  observer.emit(shift(500, 0.2))
  window.dispatchEvent(new Event('pagehide'))
  expect(observer.disconnect).toHaveBeenCalledTimes(1)
  expect(events).toHaveLength(1)
})
