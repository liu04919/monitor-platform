import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createConfig } from '../src/common/config'
import instrumentFetch from '../src/performance/fetch'
import instrumentXHR from '../src/performance/xhr'
import type { MonitorContext } from '../src/types'
import { visible } from './helpers'
import { BreadcrumbStore } from '../src/breadcrumbs'

let cleanups: (() => void)[]
beforeEach(() => {
  cleanups = []
  visible(true)
})
afterEach(() => {
  cleanups.reverse().forEach((cleanup) => cleanup())
})

function context(): MonitorContext {
  const config = createConfig({ url: 'http://localhost:3000/telemetry' })
  const breadcrumbs = new BreadcrumbStore()
  return {
    config,
    getConfig: () => config,
    report: vi.fn(),
    getPlugin: () => undefined,
    events: { on: () => () => {}, off: () => {}, emit: () => {} },
    provide: () => {},
    consume: () => undefined,
    addBreadcrumb: (item) => breadcrumbs.add(item),
    getBreadcrumbs: () => breadcrumbs.snapshot(),
    getReplayData: () => '',
    addDispose: (dispose) => {
      cleanups.push(dispose)
      return dispose
    },
    on(target, type, listener, options) {
      target.addEventListener(type, listener, options)
      const dispose = () => target.removeEventListener(type, listener, options)
      cleanups.push(dispose)
      return dispose
    },
  }
}

describe('Fetch 业务隔离', () => {
  it('只复用一次请求采集，HTTP 轨迹不带查询参数和请求体', async () => {
    const original = vi.fn().mockResolvedValue(new Response('ok'))
    vi.stubGlobal('fetch', original)
    const ctx = context()
    cleanups.push(instrumentFetch(ctx))
    await window.fetch('/business?token=secret', { method: 'POST', body: 'password=secret' })
    expect(original).toHaveBeenCalledTimes(1)
    expect(ctx.report).toHaveBeenCalledTimes(1)
    expect(ctx.getBreadcrumbs()).toEqual([
      expect.objectContaining({
        category: 'http',
        data: {
          url: 'http://localhost:3000/business',
          method: 'POST',
          status: 200,
          duration: expect.any(Number),
        },
      }),
    ])
    expect(JSON.stringify(ctx.getBreadcrumbs())).not.toContain('secret')
  })

  it('记录请求失败；SDK 自身带查询参数的请求不写轨迹', async () => {
    const failure = new Error('offline')
    const original = vi.fn().mockRejectedValueOnce(failure).mockResolvedValue(new Response())
    vi.stubGlobal('fetch', original)
    const ctx = context()
    cleanups.push(instrumentFetch(ctx))
    await expect(window.fetch('/failed')).rejects.toBe(failure)
    expect(ctx.getBreadcrumbs()[0].data).toMatchObject({ status: 0 })
    await window.fetch('/telemetry?retry=1')
    expect(ctx.getBreadcrumbs()).toHaveLength(1)
    expect(ctx.report).toHaveBeenCalledTimes(1)
  })

  it('breadcrumb 写入失败不改变 Response，也不阻断性能事件', async () => {
    const response = new Response('ok')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response))
    const ctx = context()
    ctx.addBreadcrumb = () => {
      throw new Error('breadcrumb failed')
    }
    cleanups.push(instrumentFetch(ctx))
    expect(await window.fetch('/business')).toBe(response)
    expect(ctx.report).toHaveBeenCalledTimes(1)
  })

  it('report 抛错不把成功请求变成失败，不读取 Response body', async () => {
    const response = new Response('business body', { status: 200 })
    const original = vi.fn().mockResolvedValue(response)
    vi.stubGlobal('fetch', original)
    const ctx = context()
    ctx.report = () => {
      throw new Error('monitor failure')
    }
    cleanups.push(instrumentFetch(ctx))
    expect(await window.fetch('/business')).toBe(response)
    expect(response.bodyUsed).toBe(false)
    expect(await response.text()).toBe('business body')
  })

  it('原始请求拒绝时仍返回同一个异常对象', async () => {
    const businessError = new Error('business failure')
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(businessError))
    const ctx = context()
    ctx.report = () => {
      throw new Error('monitor failure')
    }
    cleanups.push(instrumentFetch(ctx))
    await expect(window.fetch('/business')).rejects.toBe(businessError)
  })

  it('参数采集抛错时不阻断业务请求', async () => {
    const response = new Response(null, { status: 200 })
    const original = vi.fn().mockResolvedValue(response)
    vi.stubGlobal('fetch', original)
    const ctx = context()
    ctx.getConfig = () => {
      throw new Error('metadata failed')
    }
    cleanups.push(instrumentFetch(ctx))
    expect(await window.fetch('/business')).toBe(response)
    expect(ctx.report).not.toHaveBeenCalled()
  })

  it('保留 this、input 和 init，不把 SDK 自身请求再次采集', async () => {
    const original = vi.fn().mockResolvedValue(new Response())
    vi.stubGlobal('fetch', original)
    const ctx = context()
    cleanups.push(instrumentFetch(ctx))
    const init = { method: 'POST', body: 'data' }
    await window.fetch('/telemetry', init)
    expect(original.mock.contexts[0]).toBe(window)
    expect(original.mock.calls[0]).toEqual(['/telemetry', init])
    expect(ctx.report).not.toHaveBeenCalled()
  })

  it('多个实例乱序销毁时保留仍活跃的采集，停用层只转发请求', async () => {
    const response = new Response()
    const original = vi.fn().mockResolvedValue(response)
    vi.stubGlobal('fetch', original)
    const a = context(),
      b = context()
    const disposeA = instrumentFetch(a),
      disposeB = instrumentFetch(b)
    cleanups.push(disposeA, disposeB)
    disposeA()
    await window.fetch('/business')
    expect(a.report).not.toHaveBeenCalled()
    expect(b.report).toHaveBeenCalledTimes(1)
    expect(a.getBreadcrumbs()).toEqual([])
    expect(b.getBreadcrumbs()).toHaveLength(1)
    disposeB()
    expect(await window.fetch('/after-destroy')).toBe(response)
    expect(original).toHaveBeenCalledTimes(2)
    expect(a.report).not.toHaveBeenCalled()
    expect(b.report).toHaveBeenCalledTimes(1)
  })

  it('销毁时保留后来安装的第三方 Fetch 包装', async () => {
    const response = new Response()
    const original = vi.fn().mockResolvedValue(response)
    vi.stubGlobal('fetch', original)
    const ctx = context()
    const dispose = instrumentFetch(ctx)
    const previous = window.fetch
    const external: typeof fetch = (...args) => previous.apply(window, args)
    window.fetch = external

    dispose()
    expect(window.fetch).toBe(external)
    expect(await window.fetch('/business')).toBe(response)
    expect(original).toHaveBeenCalledTimes(1)
    expect(ctx.report).not.toHaveBeenCalled()
  })

  it('销毁时仍在途的业务 Fetch 不再产生监控事件', async () => {
    let resolve!: (response: Response) => void
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>((done) => {
            resolve = done
          }),
      ),
    )
    const ctx = context()
    const dispose = instrumentFetch(ctx)
    const request = window.fetch('/business')
    dispose()
    resolve(new Response())
    await request
    expect(ctx.report).not.toHaveBeenCalled()
  })
})

describe('XHR', () => {
  it('HTTP 摘要先于业务 onload 可读，loadend 不重复写轨迹', () => {
    vi.spyOn(XMLHttpRequest.prototype, 'send').mockImplementation(() => {})
    const ctx = context()
    cleanups.push(instrumentXHR(ctx))
    const request = new XMLHttpRequest()
    request.open('GET', '/business')
    let atLoad = 0
    request.onload = () => {
      atLoad = ctx.getBreadcrumbs().length
    }
    request.send()
    Object.defineProperty(request, 'readyState', { value: XMLHttpRequest.DONE })
    request.dispatchEvent(new Event('readystatechange'))
    request.dispatchEvent(new Event('load'))
    expect(atLoad).toBe(1)
    request.dispatchEvent(new Event('loadend'))
    expect(ctx.getBreadcrumbs()).toHaveLength(1)
    expect(ctx.report).toHaveBeenCalledTimes(1)
  })

  it('同一请求只产生一条摘要，排除自身上报，保留调用方的参数', () => {
    const send = vi.spyOn(XMLHttpRequest.prototype, 'send').mockImplementation(() => {})
    const ctx = context()
    cleanups.push(instrumentXHR(ctx))
    const request = new XMLHttpRequest()
    request.open('POST', '/business?token=secret')
    request.send('password=secret')
    Object.defineProperty(request, 'status', { value: 503 })
    request.dispatchEvent(new Event('loadend'))
    request.dispatchEvent(new Event('loadend'))
    expect(send).toHaveBeenCalledWith('password=secret')
    expect(ctx.getBreadcrumbs()).toEqual([
      expect.objectContaining({
        data: {
          url: 'http://localhost:3000/business',
          method: 'POST',
          status: 503,
          duration: expect.any(Number),
        },
      }),
    ])
    const own = new XMLHttpRequest()
    own.open('POST', '/telemetry?retry=1')
    own.send('{}')
    own.dispatchEvent(new Event('loadend'))
    expect(ctx.getBreadcrumbs()).toHaveLength(1)
    expect(ctx.report).toHaveBeenCalledTimes(1)
  })

  it('上报错误不冒泡为页面错误，销毁后清理尚未完成请求的监听器', () => {
    vi.spyOn(XMLHttpRequest.prototype, 'send').mockImplementation(() => {})
    const ctx = context()
    ctx.report = vi.fn(() => {
      throw new Error('report')
    })
    const dispose = instrumentXHR(ctx)
    cleanups.push(dispose)
    const request = new XMLHttpRequest()
    request.open('GET', '/business')
    request.send()
    expect(() => request.dispatchEvent(new Event('loadend'))).not.toThrow()
    expect(ctx.report).toHaveBeenCalledTimes(1)
    const pending = new XMLHttpRequest()
    pending.open('GET', '/business')
    pending.send()
    dispose()
    pending.dispatchEvent(new Event('loadend'))
    expect(ctx.report).toHaveBeenCalledTimes(1)
  })
})
