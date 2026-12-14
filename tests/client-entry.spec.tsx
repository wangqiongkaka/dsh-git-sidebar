// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createElement, type ComponentType, type ReactNode } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { apply } from '../src/client/index.tsx'
import { api, type SessionScope } from '../src/client/api.ts'
import type { SidebarTab } from '../src/client/state.ts'

const view = vi.hoisted(() => ({ props: undefined as undefined | { scope: SessionScope; onOpenWorktree(path: string): Promise<void>; onWorktreeRemoved(path: string): Promise<void>; onOpenDiff(tab: SidebarTab): void } }))
vi.mock('../src/client/GitView.tsx', () => ({ GitView: (props: typeof view.props & { reviewAction: ReactNode }) => { view.props = props; return props.reviewAction } }))
vi.mock('../src/client/DiffTab.tsx', () => ({ DiffTab: ({ diff }: { diff: { path?: string } }) => <div>{diff.path}</div> }))

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const disposers: Array<() => void> = []
afterEach(() => {
  for (const dispose of disposers.splice(0).reverse()) dispose()
  vi.restoreAllMocks()
})
const effect = (run: () => void | (() => void)) => { const dispose = run(); if (typeof dispose === 'function') disposers.push(dispose) }
const emptyWorkspaces = { list: { getSnapshot: () => ({ items: [] }), subscribe: () => () => {} } }

describe('right sidebar guide card', () => {
  it('registers native guide metadata without overriding the host card', () => {
    const registerTab = vi.fn((_definition: Parameters<Context['sidebarRightTabs']['register']>[0]) => () => {})
    const registerSlot = vi.fn((_options: { name: string }, _component: unknown) => () => {})
    const ctx = {
      effect,
      locale: { register: () => () => {}, subscribe: () => () => {}, getSnapshot: () => ({ active: 'zh' }) },
      sidebarRightTabs: { register: registerTab },
      workspaces: emptyWorkspaces,
      slots: {
        inject: (_name: string, register: () => () => void) => register(),
        register: registerSlot,
      },
    }
    apply(ctx as never)
    const definition = registerTab.mock.calls[0]![0]
    expect(definition).toMatchObject({ id: 'dsh-git-sidebar', kind: 'dsh-git' })
    const guide = definition.guide![0]!
    expect(guide).toMatchObject({ id: 'git', order: 20, icon: expect.any(Function) })
    expect(guide.title()).toBe('源代码管理')
    expect(guide.description?.()).toBe('查看变更、提交并同步分支')
    expect(registerSlot.mock.calls.map(([options]) => options.name)).not.toContain('sidebar.right.tab.guide.entry')
  })
})

describe('Git view actions', () => {
  function renderPanel() {
    const bodies = new Map<string, ComponentType<Record<string, unknown>>>()
    const opened: string[] = []
    const byId = {
      current: { id: 'current', cwd: '/repo', origin: 'user', projectionValues: {} as Record<string, unknown> },
      old: { id: 'old', cwd: '/repo/wt-old', origin: 'user' },
      sub: { id: 'sub', cwd: '/repo/wt-new', origin: 'subagent' },
      archived: { id: 'archived', cwd: '/repo/wt-archived', origin: 'user' },
    }
    // Archived sessions keep their cwd but leave every Workspace's session list.
    const workspaceSessions: Record<string, string[]> = { '/repo/wt-old': ['old'], '/repo/wt-new': ['sub'] }
    const createWorkspace = vi.fn(async ({ path }: { path: string }) => ({ workspaceId: `ws:${path}`, sessionIds: workspaceSessions[path] ?? [] }))
    const createSession = vi.fn(async () => 'created')
    const deleteWorkspace = vi.fn(async () => {})
    const ctx = {
      effect,
      locale: { register: () => () => {}, subscribe: () => () => {}, getSnapshot: () => ({ active: 'zh' }) },
      sidebarRightTabs: { register: () => () => {} },
      sessions: { list: { getSnapshot: () => ({ byId }) }, create: createSession },
      workspaces: {
        list: { getSnapshot: () => ({ items: [{ workspaceId: 'ws:/repo/wt-old', path: '/repo/wt-old' }] }), subscribe: () => () => {} },
        create: createWorkspace, delete: deleteWorkspace,
      },
      uiWorkspace: { openSession: (id: string) => { opened.push(id) } },
      slots: {
        inject: (_name: string, register: () => () => void) => register(),
        register(options: { name: string; key?: string }, component: ComponentType<Record<string, unknown>>) {
          if (options.name === 'sidebar.right.pane.tab' && options.key) bodies.set(options.key, component)
          return () => {}
        },
      },
    }
    apply(ctx as never)
    const host = document.createElement('div')
    const root = createRoot(host)
    const render = () => act(() => {
      root.render(createElement(bodies.get('dsh-git-sidebar')!, {
        sessionId: 'current', useSessions: (select: (state: { byId: typeof byId }) => unknown) => select({ byId }),
        useTabInfo: () => ({ tab: { actions: {} } }),
      }))
    })
    render()
    return { host, root, render, byId, opened, createWorkspace, createSession, deleteWorkspace }
  }

  it('keeps the review action available and distinguishes an empty result from a failed request', async () => {
    const review = vi.spyOn(api, 'review').mockRejectedValueOnce(new Error('offline')).mockResolvedValue(null)
    const { host, root } = renderPanel()
    const button = host.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!
    expect(button.textContent).toBe('审阅队友改动')
    expect(review).not.toHaveBeenCalled()
    expect(host.querySelector('[role="status"]')?.textContent).toBe('')
    await act(async () => { button.click() })
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('offline')
    await act(async () => { button.click() })
    expect(review).toHaveBeenCalledWith('current')
    expect(host.querySelector('[role="alert"]')).toBeNull()
    expect(host.querySelector('[role="status"]')?.textContent).toBe('暂无待审')
    act(() => { root.unmount() })
  })

  it('opens Worktree sessions in their own Workspace and displays a diff in a dismissible modal', async () => {
    const { root, render, byId, opened, createWorkspace, createSession, deleteWorkspace } = renderPanel()
    expect(view.props!.scope).toEqual({ sessionId: 'current', cwd: '/repo' })
    await view.props!.onOpenWorktree('/repo/wt-old')
    await view.props!.onOpenWorktree('/repo/wt-new')
    await view.props!.onOpenWorktree('/repo/wt-archived')
    expect(opened).toEqual(['old', 'created', 'created'])
    expect(createWorkspace.mock.calls).toEqual([[{ path: '/repo/wt-old' }], [{ path: '/repo/wt-new' }], [{ path: '/repo/wt-archived' }]])
    expect(createSession.mock.calls).toEqual([[{ workspaceId: 'ws:/repo/wt-new' }], [{ workspaceId: 'ws:/repo/wt-archived' }]])
    // Removing a Worktree drops the Workspace registered at its path; a path without one is left alone.
    await view.props!.onWorktreeRemoved('/repo/wt-old')
    await view.props!.onWorktreeRemoved('/repo/wt-gone')
    expect(deleteWorkspace.mock.calls).toEqual([['ws:/repo/wt-old']])
    byId.current.projectionValues.workingDirectory = '/repo/wt-old'
    render()
    expect(view.props!.scope).toEqual({ sessionId: 'current', cwd: '/repo/wt-old' })
    act(() => { view.props!.onOpenDiff({ id: 'diff:w:u:a.ts', type: 'diff', title: 'a.ts', diff: { kind: 'worktree', path: 'a.ts', staged: false } }) })
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')
    expect(dialog?.textContent).toContain('a.ts')
    act(() => { dialog!.querySelector<HTMLButtonElement>('button[aria-label="关闭"]')!.click() })
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    act(() => { root.unmount() })
  })
})

describe('Workspace Worktree icon', () => {
  it('marks linked Workspace folders after host rerenders without changing Session icons', async () => {
    vi.spyOn(api, 'gitWorktreeLinked').mockImplementation(async path => path === '/linked' ? { linked: true, main: '/main' } : { linked: false })
    const items = [
      { workspaceId: 'linked', path: '/linked' },
      { workspaceId: 'regular', path: '/regular' },
    ]
    const registered: string[] = []
    const ctx = {
      effect,
      locale: { register: () => () => {}, subscribe: () => () => {}, getSnapshot: () => ({ active: 'zh' }) },
      sidebarRightTabs: { register: () => () => {} },
      workspaces: { list: { getSnapshot: () => ({ items }), subscribe: () => () => {} } },
      slots: {
        inject: (_name: string, register: () => () => void) => register(),
        register(options: { name: string }) { registered.push(options.name); return () => {} },
      },
    }
    const host = document.createElement('div')
    const workspaceRow = (id: string) => {
      const row = document.createElement('div')
      row.dataset.rowKey = `workspace:${id}`
      row.innerHTML = '<span><svg></svg></span><span>name</span>'
      return row
    }
    const linked = workspaceRow('linked')
    const regular = workspaceRow('regular')
    const session = document.createElement('div')
    session.dataset.rowKey = 'session:one'
    session.innerHTML = '<span data-harness-icon=""></span>'
    host.append(linked, regular, session)
    document.body.append(host)
    try {
      apply(ctx as never)
      await vi.waitFor(() => { expect(linked.firstElementChild?.hasAttribute('data-git-worktree-folder')).toBe(true) })
      expect(regular.firstElementChild?.hasAttribute('data-git-worktree-folder')).toBe(false)
      expect(session.querySelector('[data-harness-icon]')).not.toBeNull()
      expect(registered).not.toContain('sidebar.session.row.leading')
      const replacement = workspaceRow('linked')
      linked.replaceWith(replacement)
      await vi.waitFor(() => { expect(replacement.firstElementChild?.hasAttribute('data-git-worktree-folder')).toBe(true) })
      for (const dispose of disposers.splice(0).reverse()) dispose()
      expect(replacement.firstElementChild?.hasAttribute('data-git-worktree-folder')).toBe(false)
    } finally {
      host.remove()
    }
  })

  it('orders Worktree groups right after their main checkout group and indents them', async () => {
    vi.spyOn(api, 'gitWorktreeLinked').mockImplementation(async path =>
      path.startsWith('/repo-') ? { linked: true, main: '/repo' } : { linked: false })
    const items = ['repo', 'repo-01', 'repo-02', 'other', 'folder', 'repo-03'].map(id => ({ workspaceId: id, path: `/${id}` }))
    const ctx = {
      effect,
      locale: { register: () => () => {}, subscribe: () => () => {}, getSnapshot: () => ({ active: 'zh' }) },
      sidebarRightTabs: { register: () => () => {} },
      workspaces: { list: { getSnapshot: () => ({ items }), subscribe: () => () => {} } },
      slots: { inject: (_name: string, register: () => () => void) => register(), register: () => () => {} },
    }
    // The host's group: a header row (wrapped like its hover card anchor) followed by its Session rows.
    const section = (id: string) => {
      const group = document.createElement('div')
      group.innerHTML = `<span><div data-row-key="workspace:${id}"><span><svg></svg></span></div></span><div data-row-key="session:${id}"></div>`
      return group
    }
    const tree = document.createElement('div')
    tree.setAttribute('role', 'tree')
    const [wt1, other, repo, wt2, folder] = [section('repo-01'), section('other'), section('repo'), section('repo-02'), section('folder')]
    // The host's tree view nests a group inside an unrelated ancestor; that group stays where the host put it.
    const nestedByHost = section('repo-03')
    folder.append(nestedByHost)
    tree.append(wt1, other, repo, wt2, folder)
    document.body.append(tree)
    try {
      apply(ctx as never)
      await vi.waitFor(() => { expect(wt1.hasAttribute('data-git-worktree-child')).toBe(true) })
      expect(tree.hasAttribute('data-git-worktree-tree')).toBe(true)
      expect([wt1, other, repo, wt2, folder].map(group => group.style.order)).toEqual(['5', '2', '4', '5', '8'])
      expect(wt2.hasAttribute('data-git-worktree-child')).toBe(true)
      expect(nestedByHost.hasAttribute('data-git-worktree-child')).toBe(false)
      expect(nestedByHost.style.order).toBe('')
      // The host moves the main checkout's group to the top; its Worktrees follow.
      tree.prepend(repo)
      await vi.waitFor(() => { expect(repo.style.order).toBe('0') })
      expect([wt1, other, wt2].map(group => group.style.order)).toEqual(['1', '4', '1'])
      for (const dispose of disposers.splice(0).reverse()) dispose()
      expect(tree.hasAttribute('data-git-worktree-tree')).toBe(false)
      expect([wt1, other, repo, wt2, folder].map(group => group.style.order)).toEqual(['', '', '', '', ''])
      expect(wt1.hasAttribute('data-git-worktree-child')).toBe(false)
    } finally {
      tree.remove()
    }
  })

  it('folds a main checkout once on load, hiding its Worktree groups until the user unfolds it', async () => {
    vi.spyOn(api, 'gitWorktreeLinked').mockImplementation(async path =>
      path.startsWith('/repo-') ? { linked: true, main: '/repo' } : { linked: false })
    const items = ['repo', 'repo-01', 'repo-02', 'other'].map(id => ({ workspaceId: id, path: `/${id}` }))
    const ctx = {
      effect,
      locale: { register: () => () => {}, subscribe: () => () => {}, getSnapshot: () => ({ active: 'zh' }) },
      sidebarRightTabs: { register: () => () => {} },
      workspaces: { list: { getSnapshot: () => ({ items }), subscribe: () => () => {} } },
      slots: { inject: (_name: string, register: () => () => void) => register(), register: () => () => {} },
    }
    // The host's group header toggles its own aria-expanded on a click, as ui-workspace does.
    const section = (id: string) => {
      const group = document.createElement('div')
      group.innerHTML = `<span><div data-row-key="workspace:${id}" role="treeitem" aria-expanded="true"><span><svg></svg></span></div></span>`
      const row = group.querySelector<HTMLElement>('[data-row-key]')!
      row.addEventListener('click', () => { row.setAttribute('aria-expanded', String(row.getAttribute('aria-expanded') !== 'true')) })
      return group
    }
    const tree = document.createElement('div')
    tree.setAttribute('role', 'tree')
    const [repo, wt1, wt2, other] = [section('repo'), section('repo-01'), section('repo-02'), section('other')]
    tree.append(repo, wt1, wt2, other)
    document.body.append(tree)
    const row = (group: HTMLElement) => group.querySelector<HTMLElement>('[data-row-key]')!
    try {
      apply(ctx as never)
      await vi.waitFor(() => { expect(wt1.hidden).toBe(true) })
      expect(row(repo).getAttribute('aria-expanded')).toBe('false')
      expect(wt2.hidden).toBe(true)
      expect(other.hidden).toBe(false)
      expect(repo.hasAttribute('data-git-worktree-open')).toBe(false)
      expect(wt2.hasAttribute('data-git-worktree-last')).toBe(true)
      expect(wt1.hasAttribute('data-git-worktree-last')).toBe(false)
      // Unfolding shows the Worktrees under it and stays unfolded across redraws.
      row(repo).click()
      await vi.waitFor(() => { expect(wt1.hidden).toBe(false) })
      expect(wt2.hidden).toBe(false)
      expect(repo.hasAttribute('data-git-worktree-open')).toBe(true)
      tree.append(section('later'))
      await new Promise(resolve => setTimeout(resolve, 0))
      expect(row(repo).getAttribute('aria-expanded')).toBe('true')
      // Folding again hides them again.
      row(repo).click()
      await vi.waitFor(() => { expect(wt1.hidden).toBe(true) })
      for (const dispose of disposers.splice(0).reverse()) dispose()
      expect([wt1.hidden, wt2.hidden]).toEqual([false, false])
      expect(wt2.hasAttribute('data-git-worktree-last')).toBe(false)
    } finally {
      tree.remove()
    }
  })
})

describe('header pending projects action', () => {
  it('shows projects with uncommitted or unpushed changes in the header and opens their session on click', async () => {
    let pendingItems = [
      { path: '/proj-a', branch: 'feat/a', uncommitted: 3, unpushed: 0 },
      { path: '/proj-b', branch: 'main', uncommitted: 1, unpushed: 2 },
      { path: '/proj-empty', branch: 'dev', uncommitted: 0, unpushed: 1 },
    ]
    const pendingSpy = vi.spyOn(api, 'gitWorkspacePending').mockImplementation(async () => ({ items: pendingItems }))
    let headerAction: ComponentType<Record<string, unknown>> | undefined
    let headerRegistration: Record<string, unknown> | undefined
    const opened: string[] = []
    const createSession = vi.fn(async ({ workspaceId }: { workspaceId: string }) => `new:${workspaceId}`)
    const workspaces = [
      { workspaceId: 'ws-a', title: 'Project A', path: '/proj-a', sessionIds: ['sub-a', 'old-a', 'recent-a', 'blank-a'] },
      { workspaceId: 'ws-b', title: 'Project B', path: '/proj-b', sessionIds: ['cur-b'] },
      { workspaceId: 'ws-clean', title: 'Clean Project', path: '/proj-clean', sessionIds: ['s-clean'] },
      { workspaceId: 'ws-empty', title: 'Empty Project', path: '/proj-empty', sessionIds: [] },
    ]
    const byId = {
      'sub-a': { id: 'sub-a', displayTitle: 'Subagent', origin: 'subagent', updatedAt: 999 },
      'old-a': { id: 'old-a', displayTitle: 'Earlier chat', origin: 'user', blank: false, updatedAt: 100 },
      'recent-a': { id: 'recent-a', displayTitle: 'Latest chat', origin: 'user', blank: false, updatedAt: 500 },
      'blank-a': { id: 'blank-a', displayTitle: 'Blank', origin: 'user', blank: true, updatedAt: 800 },
      'cur-b': { id: 'cur-b', displayTitle: 'Current chat', origin: 'user', blank: false, updatedAt: 300 },
      's-clean': { id: 's-clean', displayTitle: 'Clean chat', origin: 'user', blank: false, updatedAt: 200 },
    }
    const ctx = {
      effect,
      locale: { register: () => () => {}, subscribe: () => () => {}, getSnapshot: () => ({ active: 'zh' }) },
      sidebarRightTabs: { register: () => () => {} },
      sessions: { list: { getSnapshot: () => ({ byId }) }, create: createSession },
      workspaces: { list: { getSnapshot: () => ({ items: workspaces }), subscribe: () => () => {} } },
      uiWorkspace: { openSession: (id: string) => { opened.push(id) } },
      slots: {
        inject: (_name: string, register: () => () => void) => register(),
        register(options: Record<string, unknown>, component: ComponentType<Record<string, unknown>>) {
          if (options.name === 'conversation.session.header.actions') {
            headerRegistration = options
            headerAction = component
          }
          return () => {}
        },
      },
    }
    apply(ctx as never)
    expect(headerRegistration).toMatchObject({ name: 'conversation.session.header.actions', id: 'dsh-git-sidebar/pending-projects', order: 20 })
    const host = document.createElement('div')
    document.body.append(host)
    let root = createRoot(host)
    const render = (sessionId: string) => act(() => {
      root.render(createElement(headerAction!, {
        sessionId,
        useSessions: (select: (state: { byId: typeof byId }) => unknown) => select({ byId }),
      }))
    })
    const action = (label: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!
    const openDialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!
    const ignore = (name: string) => {
      act(() => { action(`${name} 的操作`).click() })
      const item = document.querySelector<HTMLButtonElement>('[role="menuitem"]')!
      expect(item.textContent).toContain('忽略此工作区')
      act(() => {
        item.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
        item.click()
      })
    }
    try {
      render('cur-b')
      await vi.waitFor(() => {
        expect(host.querySelector('button')?.textContent).toContain('待提交/推送')
      })
      const trigger = host.querySelector<HTMLButtonElement>('button')!
      expect(trigger.textContent).toContain('3')

      // Open popover and verify project rows, counts, branch, and session labels.
      act(() => { trigger.click() })
      const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!
      expect(dialog).not.toBeNull()
      expect(dialog.textContent).toContain('Project A')
      expect(dialog.textContent).toContain('3 未提交')
      expect(dialog.textContent).toContain('Latest chat')
      expect(dialog.textContent).toContain('Project B')
      expect(dialog.textContent).toContain('↑2 未推送')
      expect(dialog.textContent).toContain('当前')
      expect(dialog.textContent).toContain('Empty Project')
      expect(dialog.textContent).toContain('新建会话')
      expect(dialog.textContent).not.toContain('Clean Project')

      // Clicking Project A opens its most recently updated non-subagent, non-blank session and closes the popover.
      const rows = [...dialog.querySelectorAll<HTMLButtonElement>('[role="listitem"] > button')]
      await act(async () => { rows[0]!.click() })
      expect(opened).toEqual(['recent-a'])
      expect(document.querySelector('[role="dialog"]')).toBeNull()

      // Clicking Empty Project creates a new session in that workspace and opens it.
      act(() => { trigger.click() })
      const reopened = document.querySelector<HTMLElement>('[role="dialog"]')!
      await act(async () => { reopened.querySelectorAll<HTMLButtonElement>('[role="listitem"] > button')[2]!.click() })
      expect(createSession).toHaveBeenCalledWith({ workspaceId: 'ws-empty' })
      expect(opened).toEqual(['recent-a', 'new:ws-empty'])

      // Escape dismisses the popover.
      act(() => { trigger.click() })
      expect(document.querySelector('[role="dialog"]')).not.toBeNull()
      act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
      expect(document.querySelector('[role="dialog"]')).toBeNull()

      act(() => { trigger.click() })
      act(() => { action('Project A 的操作').click() })
      act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })) })
      expect(document.querySelector('[role="menuitem"]')).toBeNull()
      expect(openDialog()).not.toBeNull()

      ignore('Project A')
      expect(opened).toEqual(['recent-a', 'new:ws-empty'])
      expect(trigger.getAttribute('aria-label')).toMatch(/^2 /)
      expect(openDialog().querySelector('[role="list"]')?.textContent).not.toContain('Project A')
      expect(openDialog().querySelector('[role="list"]')?.textContent).toContain('Project B')
      expect(openDialog().querySelector('[role="status"]')?.textContent).toBe('已忽略 Project A')
      expect(openDialog().querySelector('details')?.open).toBe(false)
      expect(document.activeElement?.textContent).toBe('撤销')
      await act(async () => { (document.activeElement as HTMLButtonElement).click() })
      expect(trigger.getAttribute('aria-label')).toMatch(/^3 /)

      // When the last item is ignored, reopening on another session retains the recovery entry.
      pendingItems = pendingItems.slice(0, 1)
      await act(async () => { action('刷新').click() })
      ignore('Project A')
      expect(trigger.textContent).toBe('待提交/推送')
      expect(openDialog().textContent).toContain('没有未忽略的待办')
      act(() => { root.unmount() })
      root = createRoot(host)
      render('s-clean')
      await act(async () => { action('待提交/推送').click() })
      expect(openDialog().querySelector('details')?.open).toBe(false)
      expect(openDialog().querySelector('[role="list"]')?.textContent).not.toContain('Project A')
      act(() => { openDialog().querySelector('summary')!.click() })
      await act(async () => { action('恢复 Project A 的提醒').click() })
      expect(openDialog().querySelector('[role="list"]')?.textContent).toContain('Project A')
      expect(openDialog().querySelector('details')).toBeNull()

      // An ignored workspace that is already clean can still be restored without showing a pending row.
      ignore('Project A')
      pendingItems = []
      await act(async () => { action('刷新').click() })
      act(() => { openDialog().querySelector('summary')!.click() })
      await act(async () => { action('恢复 Project A 的提醒').click() })
      expect(host.querySelector('button')).toBeNull()
      expect(pendingSpy).toHaveBeenCalled()
    } finally {
      act(() => { root.unmount() })
      localStorage.removeItem('dsh-git-sidebar:pending-ignored-workspaces')
      host.remove()
    }
  })
})
