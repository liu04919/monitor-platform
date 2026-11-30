import type { MonitorPlugin } from '../types'
import { fetchPlugin } from './fetch'
import { clsPlugin } from './observerCLS'
import { resourcePlugin } from './observerEntries'
import { fcpPlugin } from './observerFCP'
import { lcpPlugin } from './observerLCP'
import { loadPlugin } from './observerLoad'
import { fpPlugin } from './observerPaint'
import { xhrPlugin } from './xhr'

export {
  clsPlugin,
  fcpPlugin,
  fetchPlugin,
  fpPlugin,
  lcpPlugin,
  loadPlugin,
  resourcePlugin,
  xhrPlugin,
}

export const performancePlugins = (): MonitorPlugin[] => [
  fetchPlugin(),
  resourcePlugin(),
  lcpPlugin(),
  fcpPlugin(),
  clsPlugin(),
  loadPlugin(),
  fpPlugin(),
  xhrPlugin(),
]
