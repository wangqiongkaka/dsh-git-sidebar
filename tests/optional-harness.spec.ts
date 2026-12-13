import { Context } from '@deepseek-ai/cordis'
import { expect, it, vi } from 'vitest'
import * as plugin from '../src/index.ts'

it('未安装 Harness Provider 时照常加载；它加载后注册初始化回调，卸载时释放', async () => {
  const root = new Context()
  const routes: string[] = []
  root.provide('sessions', { get: () => undefined })
  root.provide('agents', { get: () => undefined })
  root.provide('workingDirectory', { get: () => '' })
  root.provide('connection', { fetch: { register: (route: { path: string }) => { routes.push(route.path); return () => {} } } })
  const sidebar = root.plugin(plugin, { readLimit: 1024 })
  await sidebar.await()
  expect(routes).toContain('/api/git-sidebar/git.status')

  const release = vi.fn()
  const registerWorktreeSetup = vi.fn(() => release)
  const harness = root.plugin({ name: 'harness-stub', apply: (ctx: Context) => { ctx.provide('harness', { registerWorktreeSetup }) } })
  await harness.await()
  expect(registerWorktreeSetup).toHaveBeenCalledOnce()
  await harness.dispose()
  expect(release).toHaveBeenCalledOnce()
  await sidebar.dispose()
})
