import { defineConfig } from 'tsup'
import { heartbeatWorkerDefine } from './build/heartbeat-worker.ts'

export default defineConfig(async () => ({
  entry: {
    index: 'src/index.ts',
    'plugins/index': 'src/plugins/index.ts',
    'plugins/click': 'src/behavior/click.ts',
    'plugins/navigation': 'src/behavior/navigation.ts',
    'plugins/pv': 'src/behavior/pageView.ts',
    'plugins/js-error': 'src/error/jsError.ts',
    'plugins/react-error': 'src/error/reactError.tsx',
    'plugins/vue-error': 'src/error/vueError.ts',
    'plugins/cls': 'src/performance/observerCLS.ts',
    'plugins/fcp': 'src/performance/observerFCP.ts',
    'plugins/fetch': 'src/performance/fetch.ts',
    'plugins/fp': 'src/performance/observerPaint.ts',
    'plugins/lcp': 'src/performance/observerLCP.ts',
    'plugins/load': 'src/performance/observerLoad.ts',
    'plugins/resource': 'src/performance/observerEntries.ts',
    'plugins/xhr': 'src/performance/xhr.ts',
    'plugins/record-screen': 'src/replay/index.ts',
    'plugins/crash': 'src/stability/heartbeat/index.ts',
    'plugins/stutter': 'src/stability/stutter/index.ts',
    'plugins/white-screen': 'src/stability/whiteScreen.ts',
    'plugins/ai-stream': 'src/aiPerformance/stream/index.ts',
    'plugins/react-profiler': 'src/aiPerformance/reactProfiler.tsx',
  },
  format: ['esm', 'cjs'],
  // 总入口与单插件入口共用实现，避免分别初始化采集器的模块状态。
  splitting: true,
  // rrweb 的 Node 入口不提供命名导出；打包它的浏览器模块到录屏依赖中。
  noExternal: ['rrweb'],
  dts: true,
  clean: true,
  sourcemap: true,

  metafile: true,
  minify: true,
  platform: 'browser',
  target: 'es2020',
  define: await heartbeatWorkerDefine(),
}))
