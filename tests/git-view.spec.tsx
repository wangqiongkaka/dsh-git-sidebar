// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { api, SidebarApiError, type GitBranchOverview, type GitLogEntry, type GitStashEntry, type GitStatusResult, type GitTagEntry } from '../src/client/api.ts'
import { changeTree, GitView, listPathParts, previewNames, resetViewMemory } from '../src/client/GitView.tsx'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const dirtyStatus: GitStatusResult = {
  isRepo: true,
  branch: 'main',
  ahead: 0,
  behind: 0,
  entries: [
    { path: 'staged.ts', xy: 'M ' },
    { path: 'unstaged.ts', xy: ' M' },
    { path: 'new.ts', xy: '??' },
  ],
}

const stashStack: GitStashEntry[] = [
  { ref: 'stash@{0}', message: 'WIP on main: 1a2b3c4 newest' },
  { ref: 'stash@{1}', message: 'WIP on main: 5d6e7f8 older' },
]

const tagList: GitTagEntry[] = [
  { name: 'v0.2.0', subject: 'second release', remoteState: 'local' },
  { name: 'v0.1.0', subject: 'base commit', remoteState: 'synced' },
]

const logEntry: GitLogEntry = {
  hash: '1a2b3c4',
  hashFull: '1a2b3c4d5e6f70819a2b3c4d5e6f70819a2b3c4d',
  subject: 'older commit',
  author: 'Alice',
  date: '2024-01-01 10:00:00 +0800',
  refs: '',
  parents: [],
}

const flush = async (): Promise<void> => {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
}

function renderGitView(cwd = '/repo', onOpenWorktree: (path: string) => Promise<void> = async () => {},
  onWorktreeRemoved: (path: string) => Promise<void> = async () => {}): { container: HTMLDivElement; root: Root } {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  act(() => {
    root.render(createElement(GitView, {
      scope: { sessionId: 'session-1', cwd },
      onOpenFile: () => {},
      onOpenDiff: () => {},
      onPrompt: async () => {},
      onOpenWorktree,
      onWorktreeRemoved,
    }))
  })
  return { container, root }
}

/** List actions (stage all, stash, new tag, discard all) live in the "…" menu. */
function openMoreMenu(): void {
  const anchor = [...document.querySelectorAll<HTMLButtonElement>('button')]
    .find(button => button.getAttribute('aria-label') === 'More actions' || button.getAttribute('aria-label') === '更多操作')!
  act(() => { anchor.click() })
}

/** Stash and Tag start folded; open one by its list id prefix. */
function expandSection(container: HTMLElement, prefix: string): void {
  const toggle = container.querySelector<HTMLButtonElement>(`button[aria-controls^="${prefix}"]`)!
  if (toggle.getAttribute('aria-expanded') === 'false') act(() => { toggle.click() })
}

function discardButtons(): HTMLButtonElement[] {
  return [...document.querySelectorAll<HTMLButtonElement>('button')].filter(button =>
    button.textContent?.trim() === 'Discard all changes' || button.textContent?.trim() === '放弃所有更改',
  )
}

beforeEach(() => {
  vi.spyOn(api, 'gitFetch').mockResolvedValue({ ok: true })
  vi.spyOn(api, 'gitStatus').mockResolvedValue(dirtyStatus)
  vi.spyOn(api, 'gitBranch').mockResolvedValue({ current: 'main', names: ['main'] })
  vi.spyOn(api, 'gitLog').mockResolvedValue([])
  vi.spyOn(api, 'gitWorktrees').mockResolvedValue({ entries: [], pathPrefix: '' })
  vi.spyOn(api, 'gitWorktreeBases').mockResolvedValue({ remotes: [] })
  vi.spyOn(api, 'worktreeSetup').mockResolvedValue({ command: '', repository: 'test' })
  vi.spyOn(api, 'gitOperation').mockResolvedValue({ operation: null })
  vi.spyOn(api, 'gitDiscardAll').mockResolvedValue({ ok: true })
  vi.spyOn(api, 'gitStashList').mockResolvedValue({ entries: stashStack })
  vi.spyOn(api, 'gitStash').mockResolvedValue({ ok: true })
  vi.spyOn(api, 'gitStage').mockResolvedValue({ ok: true })
  vi.spyOn(api, 'gitWipCommit').mockResolvedValue({ ok: true })
  vi.spyOn(api, 'gitWipUndo').mockResolvedValue({ ok: true })
  vi.spyOn(api, 'gitStashPop').mockResolvedValue({ ok: true })
  vi.spyOn(api, 'gitTags').mockResolvedValue({ entries: tagList })
  vi.spyOn(api, 'gitTagCreate').mockResolvedValue({ ok: true })
  vi.spyOn(api, 'gitTagDelete').mockResolvedValue({ ok: true })
  vi.spyOn(api, 'gitTagPush').mockResolvedValue({ ok: true })
})

afterEach(() => {
  resetViewMemory()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('GitView change groups', () => {
  it('fetches on open and every 30 seconds, showing remote commits without syncing them', async () => {
    vi.useFakeTimers()
    vi.spyOn(api, 'gitPush').mockResolvedValue({ ok: true })
    vi.spyOn(api, 'gitFastForward').mockResolvedValue({ ok: true })
    vi.spyOn(api, 'gitRebase').mockResolvedValue({ ok: true })
    const { container, root } = renderGitView()
    try {
      await act(async () => { await vi.advanceTimersByTimeAsync(0) })
      expect(api.gitFetch).toHaveBeenCalledTimes(1)
      vi.mocked(api.gitFetch).mockImplementationOnce(async () => {
        vi.mocked(api.gitStatus).mockResolvedValue({ ...dirtyStatus, entries: [], behind: 2 })
        return { ok: true }
      })
      await act(async () => { await vi.advanceTimersByTimeAsync(29_999) })
      expect(api.gitFetch).toHaveBeenCalledTimes(1)
      expect(container.textContent).not.toContain('↓2')
      await act(async () => { await vi.advanceTimersByTimeAsync(1) })
      expect(api.gitFetch).toHaveBeenCalledTimes(2)
      expect(api.gitFetch).toHaveBeenLastCalledWith({ sessionId: 'session-1', cwd: '/repo' })
      expect(container.textContent).toContain('↓2')
      expect(container.textContent).toMatch(/2 remote commit\(s\) to sync|远端有 2 个提交待同步/)
      expect(container.textContent).not.toMatch(/Up to date with remote|已与远端同步/)
      expect(api.gitPush).not.toHaveBeenCalled()
      expect(api.gitFastForward).not.toHaveBeenCalled()
      expect(api.gitRebase).not.toHaveBeenCalled()
    } finally {
      act(() => { root.unmount() })
      container.remove()
      vi.useRealTimers()
    }
  })

  it('pauses remote checks while hidden and checks when visible or focused again', async () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    vi.useFakeTimers()
    const { container, root } = renderGitView()
    try {
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000) })
      expect(api.gitFetch).not.toHaveBeenCalled()
      visibility.mockReturnValue('visible')
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
      expect(api.gitFetch).toHaveBeenCalledTimes(1)
      await act(async () => { window.dispatchEvent(new Event('focus')) })
      expect(api.gitFetch).toHaveBeenCalledTimes(2)
      act(() => { root.unmount() })
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000); window.dispatchEvent(new Event('focus')) })
      expect(api.gitFetch).toHaveBeenCalledTimes(2)
    } finally {
      container.remove()
      vi.useRealTimers()
    }
  })

  it('keeps one remote check in flight and waits for it before manual sync', async () => {
    vi.useFakeTimers()
    let finish!: (value: { ok: true }) => void
    vi.mocked(api.gitFetch).mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    const { container, root } = renderGitView()
    try {
      await act(async () => { await vi.advanceTimersByTimeAsync(0) })
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000); window.dispatchEvent(new Event('focus')) })
      expect(api.gitFetch).toHaveBeenCalledTimes(1)
      const sync = [...container.querySelectorAll('button')].find(button => /^(Sync|同步)/.test(button.textContent ?? ''))!
      await act(async () => { sync.click() })
      expect(api.gitFetch).toHaveBeenCalledTimes(1)
      await act(async () => { finish({ ok: true }) })
      expect(api.gitFetch).toHaveBeenCalledTimes(2)
    } finally {
      act(() => { root.unmount() })
      container.remove()
      vi.useRealTimers()
    }
  })

  it('keeps local data and a fetch error until a later remote check succeeds', async () => {
    vi.useFakeTimers()
    vi.mocked(api.gitFetch).mockRejectedValueOnce(new Error('offline'))
    const { container, root } = renderGitView()
    try {
      await act(async () => { await vi.advanceTimersByTimeAsync(0) })
      expect(container.textContent).toContain('unstaged.ts')
      expect(container.textContent).toContain('offline')
      await act(async () => { await vi.advanceTimersByTimeAsync(5_000) })
      expect(container.textContent).toContain('offline')
      vi.mocked(api.gitStatus).mockResolvedValue({ ...dirtyStatus, behind: 3 })
      await act(async () => { await vi.advanceTimersByTimeAsync(25_000) })
      expect(container.textContent).not.toContain('offline')
      expect(container.textContent).toContain('↓3')
    } finally {
      act(() => { root.unmount() })
      container.remove()
      vi.useRealTimers()
    }
  })

  it('previews every full history ref on hover without changing row activation', async () => {
    const names = ['polish/service-knowledge-and-price', 'origin/polish/service-knowledge-and-price', 'origin/main', 'main', 'v0.2.0']
    vi.mocked(api.gitLog).mockResolvedValue([{ ...logEntry, refs: `HEAD -> ${names[0]}, ${names.slice(1, 4).join(', ')}, tag: v0.2.0, main` }, { ...logEntry, hashFull: '2'.repeat(40) }])
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      disconnect() {}
    })
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
    const { container, root } = renderGitView()
    try {
      await flush()
      const rows = container.querySelectorAll<HTMLElement>('[data-scroll-key="history"] [role="button"]')
      const refs = rows[0]!.querySelector<HTMLElement>('span[title=""]')!
      expect(refs.textContent).toBe(names.join(''))
      expect(rows[1]!.querySelector('span[title=""]')).toBeNull()
      expect(document.querySelector('[role="tooltip"]')).toBeNull()
      act(() => {
        refs.firstElementChild!.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }))
        refs.firstElementChild!.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true, pointerType: 'mouse' }))
      })
      const tooltip = document.querySelector('[role="tooltip"]')!
      expect(tooltip.textContent).toBe(names.join('\n'))
      expect(tooltip.parentElement).toBe(document.body)
      act(() => {
        refs.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, pointerType: 'mouse' }))
        refs.dispatchEvent(new PointerEvent('pointerleave', { bubbles: true, pointerType: 'mouse' }))
      })
      expect(document.querySelector('[role="tooltip"]')).toBeNull()
      const onOpenDiff = vi.fn()
      act(() => {
        root.render(createElement(GitView, {
          scope: { sessionId: 'session-1', cwd: '/repo' }, onOpenFile: () => {}, onOpenDiff,
          onPrompt: async () => {}, onOpenWorktree: async () => {}, onWorktreeRemoved: async () => {},
        }))
        refs.firstElementChild!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      })
      act(() => { (refs.firstElementChild as HTMLElement).click() })
      expect(onOpenDiff).toHaveBeenCalledTimes(1)
      expect(document.querySelector('[role="tooltip"]')).toBeNull()
    } finally {
      act(() => { root.unmount() })
      container.remove()
      vi.unstubAllGlobals()
    }
  })

  it('pulls all four lists at either edge, releases, and leaves ordinary scrolling and zoom alone', async () => {
    const { container, root } = renderGitView()
    try {
      await flush()
      expandSection(container, 'git-stash')
      expandSection(container, 'git-tag')
      vi.useFakeTimers()
      for (const key of ['changes', 'stash', 'tag', 'history']) {
        const box = container.querySelector<HTMLElement>(`[data-scroll-key="${key}"]`)!
        const content = box.firstElementChild!.firstElementChild as HTMLElement
        Object.defineProperties(box, { clientHeight: { value: 100 }, scrollHeight: { value: 500 } })
        const wheel = (deltaY: number, extra = {}) => {
          const event = new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true, ...extra })
          box.dispatchEvent(event)
          return event.defaultPrevented
        }
        expect(wheel(-1000)).toBe(true)
        expect(content.style.transform).toBe('translateY(36px)')
        expect(box.scrollTop).toBe(0)
        vi.advanceTimersByTime(100)
        expect(content.style.transform).toBe('')
        expect(content.style.transition).toBe('')
        expect(wheel(-50, { ctrlKey: true })).toBe(false)
        expect(wheel(-50, { deltaX: 100 })).toBe(false)
        box.scrollTop = 200
        expect(wheel(50)).toBe(false)
        expect(content.style.transform).toBe('')
        box.scrollTop = 400
        expect(wheel(1000)).toBe(true)
        expect(content.style.transform).toBe('translateY(-36px)')
        expect(box.scrollTop).toBe(400)
        expect(wheel(-50)).toBe(false)
        expect(content.style.transform).toBe('')
      }
      expect(api.gitLog).toHaveBeenCalledTimes(2)
      expect(container.querySelector('textarea')!.style.transform).toBe('')
    } finally {
      vi.useRealTimers()
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it('releases touch pulls on end or cancel and preserves horizontal and multi-touch gestures', async () => {
    const { container, root } = renderGitView()
    try {
      await flush()
      const box = container.querySelector<HTMLElement>('[data-scroll-key="changes"]')!
      const content = box.firstElementChild!.firstElementChild as HTMLElement
      Object.defineProperties(box, { clientHeight: { value: 100 }, scrollHeight: { value: 500 } })
      const touch = (type: string, points: { clientX: number; clientY: number }[]) => {
        const event = new Event(type, { bubbles: true, cancelable: true })
        Object.defineProperty(event, 'touches', { value: points })
        box.dispatchEvent(event)
        return event.defaultPrevented
      }
      for (const end of ['touchend', 'touchcancel']) {
        touch('touchstart', [{ clientX: 0, clientY: 50 }])
        expect(touch('touchmove', [{ clientX: 0, clientY: 100 }])).toBe(true)
        expect(content.style.transform).toBe('translateY(11px)')
        touch(end, [])
        expect(content.style.transform).toBe('')
      }
      box.scrollTop = 400
      touch('touchstart', [{ clientX: 0, clientY: 100 }])
      expect(touch('touchmove', [{ clientX: 0, clientY: 50 }])).toBe(true)
      expect(content.style.transform).toBe('translateY(-11px)')
      expect(touch('touchmove', [{ clientX: 0, clientY: 50 }, { clientX: 10, clientY: 50 }])).toBe(false)
      expect(content.style.transform).toBe('')
      touch('touchstart', [{ clientX: 0, clientY: 100 }])
      expect(touch('touchmove', [{ clientX: 80, clientY: 90 }])).toBe(false)
      expect(content.style.transform).toBe('')
    } finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it('disables pulls when reduced motion is requested, including changes during a pull', async () => {
    const preference = new EventTarget() as EventTarget & { matches: boolean }
    preference.matches = false
    vi.stubGlobal('matchMedia', () => preference)
    const { container, root } = renderGitView()
    try {
      await flush()
      const box = container.querySelector<HTMLElement>('[data-scroll-key="changes"]')!
      const content = box.firstElementChild!.firstElementChild as HTMLElement
      Object.defineProperties(box, { clientHeight: { value: 100 }, scrollHeight: { value: 500 } })
      const wheel = () => {
        const event = new WheelEvent('wheel', { deltaY: -50, bubbles: true, cancelable: true })
        box.dispatchEvent(event)
        return event.defaultPrevented
      }
      expect(wheel()).toBe(true)
      preference.matches = true
      preference.dispatchEvent(new Event('change'))
      expect(content.style.transform).toBe('')
      expect(wheel()).toBe(false)
      expect(content.style.transform).toBe('')
    } finally {
      act(() => { root.unmount() })
      container.remove()
      vi.unstubAllGlobals()
    }
  })

  it('summarizes a checkout conflict and keeps the Git output available', async () => {
    vi.mocked(api.gitBranch).mockResolvedValue({ current: 'main', names: ['main', 'feature'] })
    vi.spyOn(api, 'gitCheckout').mockRejectedValue(new Error("warning: refname '0.1.2' is ambiguous.\nerror: Your local changes to the following files would be overwritten by checkout:\n\tsrc/client.tsx\nPlease commit your changes or stash them before you switch branches.\nAborting"))
    const { container, root } = renderGitView()
    try {
      await flush()
      const select = container.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!
      act(() => { select.click() })
      expect(document.querySelector('[role="menu"] [aria-current="true"]')?.textContent).toBe('main')
      await act(async () => { labelledButton('feature', 'feature').click() })
      const alert = container.querySelector('[role="alert"]')!
      expect(alert.textContent).toMatch(/切换会覆盖工作区中的未提交更改|Switching would overwrite uncommitted changes/)
      expect(alert.querySelector('details')?.open).toBe(false)
      expect(alert.querySelector('pre')?.textContent).toContain('src/client.tsx')
      expect(alert.querySelector('pre')?.textContent).toContain('warning: refname')
      expect(select.textContent).toBe('main')
      expect(select.getAttribute('aria-expanded')).toBe('false')
      act(() => { alert.querySelector<HTMLButtonElement>('button')!.click() })
      expect(container.querySelector('[role="alert"]')).toBeNull()
    } finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it.each(['scroll', 'button'])('returns to 20 history entries via %s and can page again', async (method) => {
    const entries = Array.from({ length: 38 }, (_, index) => ({ ...logEntry, hash: String(index), hashFull: String(index) }))
    vi.mocked(api.gitLog).mockImplementation(async (_scope, count = 20, skip = 0) => entries.slice(skip, skip + count))
    const { container, root } = renderGitView()
    try {
      await flush()
      const history = container.querySelector<HTMLElement>('[data-scroll-key="history"]')!
      Object.defineProperties(history, { clientHeight: { value: 100 }, scrollHeight: { value: 500 } })
      const scroll = (top: number) => act(() => { history.scrollTop = top; history.dispatchEvent(new Event('scroll')) })
      const rows = () => history.querySelectorAll('[role="button"]').length
      expect(rows()).toBe(20)
      scroll(400)
      await flush()
      expect(rows()).toBe(38)
      if (method === 'scroll') scroll(0)
      else act(() => { [...container.querySelectorAll('button')].find(button => /Back to top|回到顶部/.test(button.textContent ?? ''))!.click() })
      expect(rows()).toBe(20)
      expect(history.scrollTop).toBe(0)
      expect(container.textContent).toMatch(/最近 20 条|Latest 20/)
      scroll(400)
      await flush()
      expect(rows()).toBe(38)
    } finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it.each(['page', 'refresh'])('ignores a pending history %s after scrolling back to the top', async (request) => {
    const entries = Array.from({ length: 40 }, (_, index) => ({ ...logEntry, hash: String(index), hashFull: String(index) }))
    vi.mocked(api.gitLog).mockImplementation(async (_scope, count = 20, skip = 0) => entries.slice(skip, skip + count))
    const { container, root } = renderGitView()
    try {
      await flush()
      const history = container.querySelector<HTMLElement>('[data-scroll-key="history"]')!
      Object.defineProperties(history, { clientHeight: { value: 100 }, scrollHeight: { value: 500 } })
      const scroll = (top: number) => act(() => { history.scrollTop = top; history.dispatchEvent(new Event('scroll')) })
      if (request === 'refresh') {
        scroll(400)
        await flush()
      }
      let finish!: (value: GitLogEntry[]) => void
      vi.mocked(api.gitLog).mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
      if (request === 'page') scroll(400)
      else act(() => { window.dispatchEvent(new Event('focus')) })
      scroll(0)
      await act(async () => { finish(request === 'page' ? entries.slice(20) : entries) })
      expect(history.querySelectorAll('[role="button"]')).toHaveLength(20)
      scroll(400)
      await flush()
      expect(history.querySelectorAll('[role="button"]')).toHaveLength(40)
    } finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it('shows changes while history is still loading', async () => {
    vi.mocked(api.gitLog).mockReturnValue(new Promise(() => {}))
    const { container, root } = renderGitView()
    try {
      await flush()
      expect(container.textContent).toContain('unstaged.ts')
      expect(container.textContent).not.toMatch(/Loading|加载中/)
    } finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it('ignores tag results from an older refresh', async () => {
    let finish!: (value: { entries: GitTagEntry[] }) => void
    vi.mocked(api.gitTags).mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    const { container, root } = renderGitView()
    try {
      await flush()
      act(() => { window.dispatchEvent(new Event('focus')) })
      await flush()
      await act(async () => { finish({ entries: [] }) })
      expandSection(container, 'git-tag')
      expect(container.textContent).toContain('v0.2.0')
    } finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it('keeps cached changes visible and reports a failed background refresh', async () => {
    const first = renderGitView()
    await flush()
    act(() => { first.root.unmount() })
    first.container.remove()
    vi.mocked(api.gitStatus).mockRejectedValue(new Error('refresh failed'))
    const second = renderGitView()
    try {
      await flush()
      expect(second.container.textContent).toContain('unstaged.ts')
      expect(second.container.textContent).toContain('refresh failed')
    } finally {
      act(() => { second.root.unmount() })
      second.container.remove()
    }
  })

  it('shows local changes before a slow tag query finishes', async () => {
    let finish!: (value: { entries: GitTagEntry[] }) => void
    vi.mocked(api.gitTags).mockReturnValue(new Promise(resolve => { finish = resolve }))
    const { container, root } = renderGitView()
    try {
      await flush()
      expect(container.textContent).toContain('unstaged.ts')
      expect(container.textContent).not.toMatch(/Loading|加载中/)
      await act(async () => { finish({ entries: tagList }) })
      expandSection(container, 'git-tag')
      expect(container.textContent).toContain('v0.2.0')
    } finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it('immediately restores data on reopen and refreshes it in the background', async () => {
    const first = renderGitView()
    await flush()
    act(() => { first.root.unmount() })
    first.container.remove()
    let finish!: (value: GitStatusResult) => void
    vi.mocked(api.gitStatus).mockReturnValue(new Promise(resolve => { finish = resolve }))
    const second = renderGitView()
    try {
      expect(second.container.textContent).toContain('unstaged.ts')
      expect(second.container.textContent).not.toMatch(/Loading|加载中/)
      await act(async () => { finish({ ...dirtyStatus, entries: [] }) })
      await flush()
      expect(second.container.textContent).not.toContain('unstaged.ts')
    } finally {
      act(() => { second.root.unmount() })
      second.container.remove()
    }
  })

  it('does not show another working directory’s cached data', async () => {
    const first = renderGitView()
    await flush()
    act(() => { first.root.unmount() })
    first.container.remove()
    vi.mocked(api.gitStatus).mockReturnValue(new Promise(() => {}))
    const second = renderGitView('/other-repo')
    try {
      expect(second.container.textContent).not.toContain('unstaged.ts')
      expect(second.container.textContent).toMatch(/Loading|加载中/)
    } finally {
      act(() => { second.root.unmount() })
      second.container.remove()
    }
  })
  it('splits a path into file name and directory, keeping an untracked folder whole', () => {
    expect(listPathParts('components/video/EpisodeNativeAd.nvue')).toEqual({ name: 'EpisodeNativeAd.nvue', directory: 'components/video' })
    expect(listPathParts('README.md')).toEqual({ name: 'README.md', directory: '' })
    expect(listPathParts('newdir/')).toEqual({ name: 'newdir/', directory: '' })
    expect(listPathParts('src/newdir/')).toEqual({ name: 'newdir/', directory: 'src' })
  })

  it('nests changed files by directory and compacts single-folder chains', () => {
    const tree = changeTree([
      { path: 'lib/deep/x/y.ts', xy: ' M' },
      { path: 'newdir/', xy: '??' },
      { path: 'README.md', xy: ' M' },
      { path: 'src/a.ts', xy: ' M' },
      { path: 'src/client/b.ts', xy: ' M' },
    ])
    expect(tree.files.map(entry => entry.path)).toEqual(['newdir/', 'README.md'])
    expect(tree.directories.map(directory => [directory.name, directory.path])).toEqual([['lib/deep/x', 'lib/deep/x'], ['src', 'src']])
    const src = tree.directories[1]!
    expect(src.files.map(entry => entry.path)).toEqual(['src/a.ts'])
    expect(src.directories.map(directory => [directory.name, directory.path])).toEqual([['client', 'src/client']])
    expect(src.directories[0]!.files.map(entry => entry.path)).toEqual(['src/client/b.ts'])
  })

  it('switches between tree and list, folds folders, and remembers both across a remount', async () => {
    vi.mocked(api.gitStatus).mockResolvedValue({
      ...dirtyStatus,
      entries: [{ path: 'src/a.ts', xy: ' M' }, { path: 'src/client/GitView.tsx', xy: ' M' }, { path: 'README.md', xy: ' M' }],
    })
    const fileButton = (container: HTMLElement, path: string) => container.querySelector<HTMLButtonElement>(`button[title="${path}"]`)
    const folderToggle = (container: HTMLElement, path: string) => container.querySelector<HTMLButtonElement>(`[data-change-directory="${path}"] > button`)!
    const first = renderGitView()
    try {
      await flush()
      expect(first.container.querySelector('[data-change-directory]')).toBeNull()
      expect(fileButton(first.container, 'src/client/GitView.tsx')?.textContent).toContain('src/client')
      act(() => { [...first.container.querySelectorAll<HTMLButtonElement>('button')].find(button => ['Tree', '树形'].includes(button.textContent?.trim() ?? ''))!.click() })
      expect(folderToggle(first.container, 'src/client')).not.toBeNull()
      expect(fileButton(first.container, 'src/client/GitView.tsx')?.textContent).not.toContain('src/client')
      act(() => { folderToggle(first.container, 'src').click() })
      expect(folderToggle(first.container, 'src').getAttribute('aria-expanded')).toBe('false')
      expect(fileButton(first.container, 'src/a.ts')).toBeNull()
      expect(fileButton(first.container, 'src/client/GitView.tsx')).toBeNull()
      expect(fileButton(first.container, 'README.md')).not.toBeNull()
    } finally {
      act(() => { first.root.unmount() })
      first.container.remove()
    }

    const second = renderGitView()
    try {
      await flush()
      expect(folderToggle(second.container, 'src').getAttribute('aria-expanded')).toBe('false')
      openMoreMenu()
      const list = menuItem('View as list') ?? menuItem('以列表形式查看')
      expect(list).toBeDefined()
      act(() => { list!.click() })
      expect(second.container.querySelector('[data-change-directory]')).toBeNull()
      expect(fileButton(second.container, 'src/client/GitView.tsx')?.textContent).toContain('src/client')
    } finally {
      act(() => { second.root.unmount() })
      second.container.remove()
    }

    const third = renderGitView()
    try {
      await flush()
      expect(third.container.querySelector('[data-change-directory]')).toBeNull()
      openMoreMenu()
      expect(menuItem('View as tree') ?? menuItem('以树形式查看')).toBeDefined()
    } finally {
      act(() => { third.root.unmount() })
      third.container.remove()
    }
  })

  it('pads the commit card so it ends on the same line as the chat composer card', async () => {
    const seat = document.createElement('div')
    seat.setAttribute('data-composer-seat', '')
    const card = document.createElement('div')
    card.setAttribute('data-composer-card', '')
    seat.append(card)
    document.body.append(seat)
    const rect = (bottom: number) => ({ bottom, top: bottom - 98, left: 0, right: 100, width: 100, height: 98, x: 0, y: bottom - 98, toJSON: () => ({}) }) as DOMRect
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return this === card ? rect(670) : rect(700)
    })
    vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(function (this: Element) {
      return (this === card ? [rect(670)] : []) as unknown as DOMRectList
    })
    const { container, root } = renderGitView()
    try {
      await flush()
      const commitBox = container.querySelector('textarea')!.parentElement!.parentElement!
      expect(commitBox.style.paddingBottom).toBe('30px')
      seat.remove()
      act(() => { window.dispatchEvent(new Event('resize')) })
      expect(commitBox.style.paddingBottom).toBe('')
    } finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it('commits from the send button inside the commit card', async () => {
    const commit = vi.spyOn(api, 'gitCommit').mockResolvedValue({ ok: true })
    const { container, root } = renderGitView()
    try {
      await flush()
      const button = [...container.querySelectorAll<HTMLButtonElement>('button')]
        .find(node => node.getAttribute('aria-label') === 'Commit' || node.getAttribute('aria-label') === '提交')!
      expect(button.disabled).toBe(true)
      const input = container.querySelector('textarea')!
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, 'feat: card')
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
      expect(button.disabled).toBe(false)
      await act(async () => { button.click() })
      expect(commit).toHaveBeenCalledWith({ sessionId: 'session-1', cwd: '/repo' }, 'feat: card')
    } finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it('renders one changes list with stage checkboxes; stash and tag start folded', async () => {
    const { container, root } = renderGitView()
    try {
      await flush()
      const toggles = [...container.querySelectorAll<HTMLButtonElement>('button[aria-controls^="git-"]')]
      expect(toggles.map(button => button.getAttribute('aria-controls')?.replace(/-:.*$/, ''))).toEqual([
        'git-changes',
        'git-stash-entries',
        'git-tag-entries',
        'git-history',
      ])
      expect(toggles.map(button => button.getAttribute('aria-expanded'))).toEqual(['true', 'false', 'false', 'true'])
      expect(container.textContent).toContain('staged.ts')
      expect(container.textContent).toContain('unstaged.ts')
      expect(container.textContent).toContain('new.ts')
      const checks = [...container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
      expect(checks.map(check => check.checked)).toEqual([true, false, false])

      await act(async () => { checks[1]!.click(); await Promise.resolve() })
      expect(api.gitStage).toHaveBeenCalledWith({ sessionId: 'session-1', cwd: '/repo' }, 'unstaged.ts')

      const headerLink = (labels: string[]) => [...container.querySelectorAll<HTMLButtonElement>('button')].find(button => labels.includes(button.textContent?.trim() ?? ''))
      // Hold the refresh after "stage all" open: the list stays in place with no loading placeholder.
      let releaseStatus!: () => void
      vi.mocked(api.gitStatus).mockImplementationOnce(() => new Promise(resolve => { releaseStatus = () => { resolve(dirtyStatus) } }))
      await act(async () => { headerLink(['Stage all', '全部 Add'])!.click(); await Promise.resolve(); await Promise.resolve() })
      expect(api.gitStage).toHaveBeenCalledWith({ sessionId: 'session-1', cwd: '/repo' })
      expect(container.textContent).not.toMatch(/Loading…|加载中…/)
      expect(container.textContent).toContain('unstaged.ts')
      await act(async () => { releaseStatus(); await Promise.resolve() })
      await flush()
      act(() => { headerLink(['Tree', '树形'])!.click() })
      expect(headerLink(['List', '列表'])).toBeDefined()

      act(() => { toggles[0]!.click() })
      expect(toggles[0]!.getAttribute('aria-expanded')).toBe('false')
      expect(container.textContent).not.toContain('staged.ts')
    } finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it('confirms discard-all and clears all changes on success', async () => {
    const cleanTracked: GitStatusResult = {
      ...dirtyStatus,
      entries: [],
    }
    const { container, root } = renderGitView()
    try {
      await flush()
      openMoreMenu()
      expect(discardButtons()).toHaveLength(1)
      act(() => { discardButtons()[0]!.click() })
      expect(document.body.textContent).toMatch(/Discard all 3 uncommitted changes|放弃全部 3 项未提交更改/)
      expect(document.body.textContent).toMatch(/delete added and untracked files|删除已 Add 和未 Add 的新增文件/)

      vi.mocked(api.gitStatus).mockResolvedValue(cleanTracked)
      const confirm = discardButtons().at(-1)!
      await act(async () => { confirm.click(); await Promise.resolve() })
      await flush()

      expect(api.gitDiscardAll).toHaveBeenCalledWith({ sessionId: 'session-1', cwd: '/repo' })
      expect(api.gitStatus).toHaveBeenCalledTimes(3)
      expect(container.textContent).not.toContain('staged.ts')
      expect(container.textContent).not.toContain('unstaged.ts')
      expect(container.textContent).not.toContain('new.ts')
      openMoreMenu()
      expect(discardButtons()[0]!.disabled).toBe(true)
    } finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it('offers discard-all as a shortcut in the changes header, behind the same confirm', async () => {
    vi.mocked(api.gitStatus).mockResolvedValue({ ...dirtyStatus, entries: [{ path: 'new.ts', xy: '??' }] })
    const { container, root } = renderGitView()
    try {
      await flush()
      const shortcut = [...container.querySelectorAll<HTMLButtonElement>('button')]
        .find(button => button.textContent?.trim() === 'Discard all' || button.textContent?.trim() === '放弃全部')
      expect(shortcut).toBeDefined()
      expect(shortcut!.disabled).toBe(false)
      act(() => { shortcut!.click() })
      // No menu was opened: the only long-label button is the confirm modal's.
      const confirm = discardButtons().at(-1)!
      await act(async () => { confirm.click(); await Promise.resolve() })
      await flush()

      expect(api.gitDiscardAll).toHaveBeenCalledWith({ sessionId: 'session-1', cwd: '/repo' })
    } finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it('keeps the current list and reports an error when discard-all fails', async () => {
    vi.mocked(api.gitDiscardAll).mockRejectedValue(new Error('discard failed'))
    const { container, root } = renderGitView()
    try {
      await flush()
      openMoreMenu()
      act(() => { discardButtons()[0]!.click() })
      const confirm = discardButtons().at(-1)!
      await act(async () => { confirm.click(); await Promise.resolve() })
      await flush()

      expect(container.textContent).toContain('discard failed')
      expect(container.textContent).toContain('staged.ts')
      expect(container.textContent).toContain('unstaged.ts')
      expect(container.textContent).toContain('new.ts')
    } finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })
})

/** The stash section's action button (header) by its label. */
function stashSaveButton(): HTMLButtonElement {
  return [...document.querySelectorAll<HTMLButtonElement>('button')]
    .find(button => button.textContent?.trim() === 'Stash all' || button.textContent?.trim() === '存入 Stash')!
}

/** A menu item by its visible label (the Menu renders through a portal). */
function menuItem(label: string): HTMLElement | undefined {
  return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
    .find(node => node.textContent?.trim() === label)
}

describe('GitView stash', () => {
  it('lists the stash stack newest first with its count', async () => {
    const { container, root } = renderGitView()
    try {
      await flush()
      expandSection(container, 'git-stash-entries')
      expect(container.textContent).toMatch(/Stash\s*2/)
      expect(container.textContent).toContain('stash@{0}')
      expect(container.textContent).toContain('WIP on main: 1a2b3c4 newest')
      expect(container.textContent).toContain('stash@{1}')
      const refs = [...container.querySelectorAll('[id^="git-stash-entries-"] button')]
        .map(node => node.textContent ?? '')
      expect(refs[0]).toContain('stash@{0}')
      expect(refs[1]).toContain('stash@{1}')
    } finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  // WHY: stashing is only meaningful when there is something to stash; an
  // enabled button on a clean tree just produces a git error.
  it('disables the stash button when the three change groups are empty', async () => {
    vi.mocked(api.gitStatus).mockResolvedValue({ isRepo: true, branch: 'main', ahead: 0, behind: 0, entries: [] })
    const { container, root } = renderGitView()
    try {
      await flush()
      openMoreMenu()
      expect(stashSaveButton().disabled).toBe(true)
    } finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it('stashes every change and refreshes the panel', async () => {
    const { container, root } = renderGitView()
    try {
      await flush()
      openMoreMenu()
      expect(stashSaveButton().disabled).toBe(false)
      await act(async () => { stashSaveButton().click(); await Promise.resolve() })
      await flush()

      expect(api.gitStash).toHaveBeenCalledWith({ sessionId: 'session-1', cwd: '/repo' })
      expect(api.gitStatus).toHaveBeenCalledTimes(3)
      expect(api.gitStashList).toHaveBeenCalledTimes(3)
    } finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it('commits as WIP from the more menu and only offers undo when HEAD is a WIP commit', async () => {
    const menuButton = (labels: string[]): HTMLButtonElement => [...document.querySelectorAll<HTMLButtonElement>('button')]
      .find(button => labels.includes(button.textContent?.trim() ?? ''))!
    vi.mocked(api.gitLog).mockResolvedValue([{ ...logEntry, subject: 'WIP', refs: 'HEAD -> main' }])
    const { container, root } = renderGitView()
    try {
      await flush()
      openMoreMenu()
      expect(menuButton(['Undo WIP…', '撤销 WIP…']).disabled).toBe(false)
      await act(async () => { menuButton(['Commit as WIP', '提交为 WIP']).click(); await Promise.resolve() })
      await flush()
      expect(api.gitWipCommit).toHaveBeenCalledWith({ sessionId: 'session-1', cwd: '/repo' })
      expect(api.gitStatus).toHaveBeenCalledTimes(3)

      vi.mocked(api.gitLog).mockResolvedValue([{ ...logEntry, refs: 'HEAD -> main' }])
      openMoreMenu()
      await act(async () => { menuButton(['Refresh', '刷新']).click(); await Promise.resolve() })
      await flush()
      openMoreMenu()
      expect(menuButton(['Undo WIP…', '撤销 WIP…']).disabled).toBe(true)
    } finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it('offers reset-to-remote only when ahead, and unwinds after confirming', async () => {
    vi.spyOn(api, 'gitResetToUpstream').mockResolvedValue({ ok: true })
    vi.mocked(api.gitStatus).mockResolvedValue({ ...dirtyStatus, ahead: 2 })
    const buttons = (labels: string[]): HTMLButtonElement[] => [...document.querySelectorAll<HTMLButtonElement>('button')]
      .filter(button => labels.includes(button.textContent?.trim() ?? ''))
    const { container, root } = renderGitView()
    try {
      await flush()
      openMoreMenu()
      act(() => { buttons(['Reset to remote…', '回到远端状态…'])[0]!.click() })
      expect(document.body.textContent).toMatch(/2 local commit|2 个提交/)
      await act(async () => { buttons(['Reset to remote', '回到远端状态']).at(-1)!.click(); await Promise.resolve() })
      await flush()
      expect(api.gitResetToUpstream).toHaveBeenCalledWith({ sessionId: 'session-1', cwd: '/repo' })

      vi.mocked(api.gitStatus).mockResolvedValue(dirtyStatus)
      openMoreMenu()
      await act(async () => { buttons(['Refresh', '刷新'])[0]!.click(); await Promise.resolve() })
      await flush()
      openMoreMenu()
      expect(buttons(['Reset to remote…', '回到远端状态…'])[0]!.disabled).toBe(true)
    } finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it('asks before sync would push a WIP commit, and pushes only after confirming', async () => {
    vi.spyOn(api, 'gitFetch').mockResolvedValue({ ok: true })
    vi.spyOn(api, 'gitPush').mockResolvedValue({ ok: true })
    vi.mocked(api.gitStatus).mockResolvedValue({ ...dirtyStatus, ahead: 1 })
    vi.mocked(api.gitLog).mockResolvedValue([{ ...logEntry, subject: 'WIP', refs: 'HEAD -> main' }])
    const buttons = (labels: string[]): HTMLButtonElement[] => [...document.querySelectorAll<HTMLButtonElement>('button')]
      .filter(button => labels.some(label => (button.textContent?.trim() ?? '').startsWith(label)))
    const { container, root } = renderGitView()
    try {
      await flush()
      await act(async () => { buttons(['Sync', '同步'])[0]!.click(); await Promise.resolve() })
      await flush()
      expect(api.gitFetch).toHaveBeenCalledTimes(2)
      expect(api.gitPush).not.toHaveBeenCalled()
      expect(document.body.textContent).toMatch(/Push WIP commit|推送 WIP 提交/)

      await act(async () => { buttons(['Push anyway', '仍然推送'])[0]!.click(); await Promise.resolve() })
      await flush()
      expect(api.gitPush).toHaveBeenCalledWith({ sessionId: 'session-1', cwd: '/repo' })
    } finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it('fast-forwards without asking when sync finds the remote ahead and nothing local to push', async () => {
    vi.spyOn(api, 'gitFetch').mockResolvedValue({ ok: true })
    vi.spyOn(api, 'gitPush').mockResolvedValue({ ok: true })
    vi.spyOn(api, 'gitRebase').mockResolvedValue({ ok: true })
    vi.spyOn(api, 'gitFastForward').mockResolvedValue({ ok: true })
    vi.mocked(api.gitStatus).mockResolvedValueOnce(dirtyStatus).mockResolvedValue({ ...dirtyStatus, behind: 2 })
    const buttons = (labels: string[]): HTMLButtonElement[] => [...document.querySelectorAll<HTMLButtonElement>('button')]
      .filter(button => labels.some(label => (button.textContent?.trim() ?? '').startsWith(label)))
    const { container, root } = renderGitView()
    try {
      await flush()
      await act(async () => { buttons(['Sync', '同步'])[0]!.click(); await Promise.resolve() })
      await flush()
      expect(api.gitFastForward).toHaveBeenCalledWith({ sessionId: 'session-1', cwd: '/repo' })
      expect(api.gitRebase).not.toHaveBeenCalled()
      expect(api.gitPush).not.toHaveBeenCalled()
      expect(document.body.textContent).not.toMatch(/Remote has new commits|远端有新提交/)
    } finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it('offers to rebase onto the upstream when sync finds the remote ahead, then pushes', async () => {
    vi.spyOn(api, 'gitFetch').mockResolvedValue({ ok: true })
    vi.spyOn(api, 'gitPush').mockResolvedValue({ ok: true })
    vi.spyOn(api, 'gitRebase').mockResolvedValue({ ok: true })
    // Before the fetch the panel sees nothing behind; the fetch reveals 3 remote commits.
    vi.mocked(api.gitStatus).mockResolvedValueOnce({ ...dirtyStatus, ahead: 1 }).mockResolvedValue({ ...dirtyStatus, ahead: 1, behind: 3 })
    const buttons = (labels: string[]): HTMLButtonElement[] => [...document.querySelectorAll<HTMLButtonElement>('button')]
      .filter(button => labels.some(label => (button.textContent?.trim() ?? '').startsWith(label)))
    const { container, root } = renderGitView()
    try {
      await flush()
      await act(async () => { buttons(['Sync', '同步'])[0]!.click(); await Promise.resolve() })
      await flush()
      expect(api.gitPush).not.toHaveBeenCalled()
      expect(document.body.textContent).toMatch(/3 commit|3 个提交/)

      await act(async () => { buttons(['Rebase and push', '变基并推送'])[0]!.click(); await Promise.resolve() })
      await flush()
      expect(api.gitRebase).toHaveBeenCalledWith({ sessionId: 'session-1', cwd: '/repo' }, '@{upstream}')
      expect(api.gitPush).toHaveBeenCalledTimes(1)
    } finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it('pops the clicked entry from its row menu', async () => {
    const { container, root } = renderGitView()
    try {
      await flush()
      expandSection(container, 'git-stash-entries')
      const row = container.querySelector<HTMLButtonElement>('[id^="git-stash-entries-"] button')!
      await act(async () => { row.click(); await Promise.resolve() })
      const pop = menuItem('Pop')
      expect(pop).toBeDefined()
      await act(async () => { pop!.click(); await Promise.resolve() })
      await flush()

      expect(api.gitStashPop).toHaveBeenCalledWith({ sessionId: 'session-1', cwd: '/repo' }, 'stash@{0}')
    } finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })
})

/** The stash section element (the block that owns the entry list). */
function stashSection(container: HTMLElement): HTMLElement {
  return container.querySelector<HTMLElement>('[id^="git-stash-entries-"]')!.parentElement!
}

describe('GitView stash errors', () => {
  // WHY: an error about a stash lands next to the stash section; down by the
  // commit box it reads as a commit failure and is easy to miss entirely.
  it('reports a failed pop inside the stash section, not the commit box', async () => {
    vi.mocked(api.gitStashPop).mockRejectedValueOnce(new Error('pop conflicted'))
    const { container, root } = renderGitView()
    try {
      await flush()
      expandSection(container, 'git-tag-entries')
      expandSection(container, 'git-stash-entries')
      const row = container.querySelector<HTMLButtonElement>('[id^="git-stash-entries-"] button')!
      await act(async () => { row.click(); await Promise.resolve() })
      await act(async () => { menuItem('Pop')!.click(); await Promise.resolve() })
      await flush()

      const shown = [...container.querySelectorAll('[class*="gitError"]')]
        .filter(node => node.textContent?.includes('pop conflicted'))
      expect(shown).toHaveLength(1)
      expect(stashSection(container).contains(shown[0]!)).toBe(true)

      // A later successful stash clears it.
      openMoreMenu()
      await act(async () => { stashSaveButton().click(); await Promise.resolve() })
      await flush()
      expect(container.textContent).not.toContain('pop conflicted')
    } finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })
})

/** A button by either locale's label (the suite runs under whichever is active). */
function labelledButton(en: string, zh: string): HTMLButtonElement {
  return [...document.querySelectorAll<HTMLButtonElement>('button')]
    .find(button => button.textContent?.trim() === en || button.textContent?.trim() === zh)!
}

/** The tag section element (the block that owns the tag list). */
function tagSection(container: HTMLElement): HTMLElement {
  return container.querySelector<HTMLElement>('[id^="git-tag-entries-"]')!.parentElement!
}

function tagInput(placeholderPart: string): HTMLInputElement {
  return [...document.querySelectorAll<HTMLInputElement>('input')]
    .find(input => input.placeholder.includes(placeholderPart))!
}

/** Type into a controlled React input (the value setter is on the prototype). */
function typeInto(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  act(() => {
    setter.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

describe('GitView tags', () => {
  it('lists tags newest first with their count and subject', async () => {
    const { container, root } = renderGitView()
    try {
      await flush()
      expandSection(container, 'git-tag-entries')
      expect(container.textContent).toMatch(/Tag\s*2/)
      const rows = [...container.querySelectorAll('[id^="git-tag-entries-"] button')].map(node => node.textContent ?? '')
      expect(rows[0]).toContain('v0.2.0')
      expect(rows[0]).toContain('second release')
      expect(rows[0]).toMatch(/Not synced|未同步/)
      expect(rows[1]).toContain('v0.1.0')
      expect(rows[1]).toMatch(/Synced|已同步/)

      await act(async () => { container.querySelectorAll<HTMLButtonElement>('[id^="git-tag-entries-"] button')[1]!.click(); await Promise.resolve() })
      expect((menuItem('Push to remote') ?? menuItem('推送到远端'))?.hasAttribute('disabled')).toBe(true)
    } finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  // WHY: the message field is what decides lightweight vs annotated. An empty
  // message must reach the host as "no message", not as an empty annotation.
  it('creates a lightweight tag on HEAD from the section header', async () => {
    const { container, root } = renderGitView()
    try {
      await flush()
      openMoreMenu()
      act(() => { labelledButton('New tag…', '新建 Tag…').click() })
      const create = labelledButton('Create', '创建')
      expect(create.disabled).toBe(true)

      typeInto(tagInput('v1.2.0'), 'v1.0.0')
      await act(async () => { labelledButton('Create', '创建').click(); await Promise.resolve() })
      await flush()

      expect(api.gitTagCreate).toHaveBeenCalledWith({ sessionId: 'session-1', cwd: '/repo' }, 'v1.0.0', '', undefined)
      expect(api.gitTags).toHaveBeenCalledTimes(3)
      expect(tagInput('v1.2.0')).toBeUndefined()
    } finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  // WHY: the whole point of the history entry is tagging a commit that is not
  // HEAD; losing the hash would silently tag the latest commit instead.
  it('creates an annotated tag on the right-clicked commit', async () => {
    vi.mocked(api.gitLog).mockResolvedValue([logEntry])
    const { container, root } = renderGitView()
    try {
      await flush()
      const row = container.querySelector<HTMLElement>('[class*="gitLogRow"]')!
      act(() => { row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true })) })
      const entry = menuItem('Create tag…') ?? menuItem('创建 Tag…')
      expect(entry).toBeDefined()
      act(() => { entry!.click() })
      expect(document.body.textContent).toContain('1a2b3c4')
      expect(document.body.textContent).toContain('older commit')

      typeInto(tagInput('v1.2.0'), 'v1.0.0')
      typeInto(tagInput('optional') ?? tagInput('选填'), 'release notes')
      await act(async () => { labelledButton('Create', '创建').click(); await Promise.resolve() })
      await flush()

      expect(api.gitTagCreate).toHaveBeenCalledWith(
        { sessionId: 'session-1', cwd: '/repo' }, 'v1.0.0', 'release notes', logEntry.hashFull,
      )
    } finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  // WHY: a rejected name is the common case (git's ref rules are strict), and
  // closing the dialog would throw away the message the user just wrote.
  it('keeps the create dialog open and its input intact when the host rejects the name', async () => {
    vi.mocked(api.gitTagCreate).mockRejectedValueOnce(new Error('invalid tag name'))
    const { container, root } = renderGitView()
    try {
      await flush()
      openMoreMenu()
      act(() => { labelledButton('New tag…', '新建 Tag…').click() })
      typeInto(tagInput('v1.2.0'), 'bad name')
      await act(async () => { labelledButton('Create', '创建').click(); await Promise.resolve() })
      await flush()

      expect(document.body.textContent).toContain('invalid tag name')
      expect(tagInput('v1.2.0').value).toBe('bad name')
    } finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  // WHY: a tag error belongs next to the tag section; by the commit box it
  // reads as a commit failure, exactly the mistake the stash section fixed.
  it('reports a failed push inside the tag section after confirming', async () => {
    vi.mocked(api.gitTagPush).mockRejectedValueOnce(new Error('remote rejected'))
    const { container, root } = renderGitView()
    try {
      await flush()
      expandSection(container, 'git-tag-entries')
      const row = container.querySelector<HTMLButtonElement>('[id^="git-tag-entries-"] button')!
      await act(async () => { row.click(); await Promise.resolve() })
      const push = menuItem('Push to remote') ?? menuItem('推送到远端')
      expect(push).toBeDefined()
      act(() => { push!.click() })
      // The confirm modal repeats the action label; the last one is its button.
      const confirm = [...document.querySelectorAll<HTMLButtonElement>('button')]
        .filter(button => button.textContent?.trim() === 'Push to remote' || button.textContent?.trim() === '推送到远端')
        .at(-1)!
      await act(async () => { confirm.click(); await Promise.resolve() })
      await flush()

      expect(api.gitTagPush).toHaveBeenCalledWith({ sessionId: 'session-1', cwd: '/repo' }, 'v0.2.0')
      const shown = [...container.querySelectorAll('[class*="gitError"]')]
        .filter(node => node.textContent?.includes('remote rejected'))
      expect(shown).toHaveLength(1)
      expect(tagSection(container).contains(shown[0]!)).toBe(true)
    } finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })
})

describe('branch name previews', () => {
  it('spells out a short list and collapses a long one into a count', () => {
    expect(previewNames(['a', 'b'])).toBe('a, b')
    const long = previewNames(Array.from({ length: 11 }, (_, index) => `b${index}`))
    expect(long).toContain('b7')
    expect(long).not.toContain('b8')
    expect(long).toMatch(/3/)
  })
})

describe('GitView branch manager', () => {
  const overview: GitBranchOverview = {
    current: 'main',
    remote: 'origin',
    local: [
      { name: 'main', current: true, merged: true, gone: false, ahead: 0, behind: 0, date: '2024-01-02', subject: 'base' },
      { name: 'done', current: false, merged: true, gone: false, ahead: 0, behind: 0, date: '2024-01-01', subject: 'merged work' },
      { name: 'wip', current: false, merged: false, gone: true, upstream: 'origin/wip', ahead: 1, behind: 0, date: '2024-01-03', subject: 'unmerged work' },
    ],
    remotes: [
      { name: 'origin/done', current: false, merged: true, gone: false, ahead: 0, behind: 0, date: '2024-01-01', subject: 'merged work' },
    ],
  }

  /** Open the "…" menu and the branch manager behind it. */
  async function openBranchManager(): Promise<void> {
    openMoreMenu()
    const manage = menuItem('Manage branches…') ?? menuItem('分支管理…')
    expect(manage).toBeDefined()
    await act(async () => { manage!.click(); await Promise.resolve() })
    await flush()
  }

  function labelled(...labels: string[]): HTMLButtonElement[] {
    return [...document.querySelectorAll<HTMLButtonElement>('button')]
      .filter(button => labels.includes(button.textContent?.trim() ?? ''))
  }

  beforeEach(() => {
    vi.spyOn(api, 'gitBranchList').mockResolvedValue(overview)
  })

  it('selects the merged local branches, deletes them in one batch and reports what git refused', async () => {
    vi.spyOn(api, 'gitBranchDelete').mockResolvedValue({ failed: [{ name: 'done', message: 'not fully merged' }] })
    const { container, root } = renderGitView()
    try {
      await flush()
      await openBranchManager()
      const boxes = [...document.querySelectorAll<HTMLInputElement>('[class*="gitBranchRow"] input')]
      expect(boxes).toHaveLength(3)
      // The current branch can never be part of a cleanup.
      expect(boxes[0]!.disabled).toBe(true)

      act(() => { labelled('Select merged', '选择已合并')[0]!.click() })
      const deleteSelected = labelled('Delete selected (1)', '删除所选（1）')
      expect(deleteSelected).toHaveLength(1)
      act(() => { deleteSelected[0]!.click() })
      await act(async () => { labelled('Delete', '删除').at(-1)!.click(); await Promise.resolve() })
      await flush()

      expect(api.gitBranchDelete).toHaveBeenCalledWith({ sessionId: 'session-1', cwd: '/repo' }, ['done'], { remote: false, force: false })
      expect(container.textContent).toContain('not fully merged')
    } finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it('keeps a long selection out of the confirm dialog, spelling out the count instead', async () => {
    const many = Array.from({ length: 12 }, (_, index) => ({
      name: `b${String(index + 1).padStart(2, '0')}`,
      current: false, merged: true, gone: false, ahead: 0, behind: 0, date: '2024-01-01', subject: 'merged work',
    }))
    vi.mocked(api.gitBranchList).mockResolvedValue({ ...overview, local: [overview.local[0]!, ...many] })
    vi.spyOn(api, 'gitBranchDelete').mockResolvedValue({ failed: [] })
    const { container, root } = renderGitView()
    try {
      await flush()
      await openBranchManager()
      act(() => { labelled('Select merged', '选择已合并')[0]!.click() })
      act(() => { labelled('Delete selected (12)', '删除所选（12）')[0]!.click() })

      const dialog = document.body.textContent ?? ''
      // The first names still show; the tail collapses into a count.
      expect(dialog).toContain('b01')
      expect(dialog).toContain('b08')
      expect(dialog).not.toContain('b09')
      expect(dialog).not.toContain('b12')
    } finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it('deletes the checked branches on the remote from the remote list', async () => {
    vi.spyOn(api, 'gitBranchDelete').mockResolvedValue({ failed: [] })
    const { container, root } = renderGitView()
    try {
      await flush()
      await openBranchManager()
      act(() => { labelled('Remote', '远程分支')[0]!.click() })
      act(() => { labelled('Select merged', '选择已合并')[0]!.click() })
      act(() => { labelled('Delete selected (1)', '删除所选（1）')[0]!.click() })
      await act(async () => { labelled('Delete', '删除').at(-1)!.click(); await Promise.resolve() })
      await flush()

      expect(api.gitBranchDelete).toHaveBeenCalledWith({ sessionId: 'session-1', cwd: '/repo' }, ['origin/done'], { remote: true, force: false })
    } finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })
})

describe('GitView worktree', () => {
  it('keeps a custom path on reselection and distinguishes a local base from a remote with the same name', async () => {
    vi.mocked(api.gitWorktreeBases).mockResolvedValue({ remotes: ['origin/topic'], defaultRemote: null })
    vi.mocked(api.gitBranch).mockResolvedValue({ current: 'main', names: ['main', 'origin/topic'] })
    const add = vi.spyOn(api, 'gitWorktreeAdd').mockResolvedValue({ path: '/custom' })
    const { root } = renderGitView()
    try {
      await flush()
      openMoreMenu()
      act(() => { labelledButton('Git worktrees…', 'Git Worktree…').click() })
      await flush()
      const dialog = document.querySelector('[role="dialog"]')!
      const [branch, base] = dialog.querySelectorAll<HTMLButtonElement>('button[aria-haspopup="menu"]')
      const [name, path] = dialog.querySelectorAll<HTMLInputElement>('form input')
      typeInto(name!, 'task')
      typeInto(path!, '/custom')
      act(() => { branch!.click() })
      act(() => { document.querySelector<HTMLButtonElement>('[role="menuitem"]')!.click() })
      expect(path!.value).toBe('/custom')
      expect(labelledButton('Create', '新建').disabled).toBe(true)
      act(() => { base!.click() })
      expect(document.querySelector('[role="menu"] [aria-current]')).toBeNull()
      const items = document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')
      expect(items[0]!.disabled).toBe(true)
      act(() => { items[items.length - 1]!.click() })
      await act(async () => { labelledButton('Create', '新建').click() })
      expect(add).toHaveBeenCalledWith(expect.anything(), '/custom', 'task', 'refs/heads/origin/topic', undefined)
    } finally {
      act(() => { root.unmount() })
    }
  })

  it('keeps the remote selection and draft on fetch failure and requires an explicit cached creation', async () => {
    vi.mocked(api.gitWorktreeBases).mockResolvedValue({ remotes: ['origin/trunk', 'origin/topic'], defaultRemote: 'origin/trunk' })
    vi.mocked(api.gitBranch).mockResolvedValue({ current: 'main', names: ['main', 'origin/topic'] })
    const add = vi.spyOn(api, 'gitWorktreeAdd').mockRejectedValueOnce(new SidebarApiError('worktree-fetch-cached', 'offline'))
      .mockResolvedValue({ path: '/repo-wt/task' })
    const open = vi.fn(async () => {})
    const { container, root } = renderGitView('/repo', open)
    try {
      await flush()
      openMoreMenu()
      act(() => { labelledButton('Git worktrees…', 'Git Worktree…').click() })
      await flush()
      const base = document.querySelector<HTMLButtonElement>('button[aria-label="Base branch"],button[aria-label="基准分支"]')!
      expect(base.textContent).toBe('origin/trunk')
      act(() => { base.click() })
      const topics = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].filter(item => item.textContent === 'origin/topic')
      expect(topics).toHaveLength(2)
      act(() => { topics[0]!.click() })
      const input = document.querySelector<HTMLInputElement>('input[aria-label="New branch name"], input[aria-label="新分支名称"]')!
      typeInto(input, 'task')
      await act(async () => { window.dispatchEvent(new Event('focus')) })
      await act(async () => { labelledButton('Create', '新建').click() })
      expect(add).toHaveBeenCalledTimes(1)
      expect(add).toHaveBeenLastCalledWith(expect.anything(), 'task', 'task', 'refs/remotes/origin/topic', undefined)
      expect(open).not.toHaveBeenCalled()
      expect(input.value).toBe('task')
      expect(base.textContent).toBe('origin/topic')
      expect(document.querySelector('[role="alert"]')?.textContent).toContain('offline')
      await act(async () => { labelledButton('Create from cache', '使用缓存创建').click() })
      expect(add).toHaveBeenLastCalledWith(expect.anything(), 'task', 'task', 'refs/remotes/origin/topic', true)
      expect(open).toHaveBeenCalledWith('/repo-wt/task')
    } finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  it('retries without offering a missing cache', async () => {
    vi.mocked(api.gitWorktreeBases).mockResolvedValue({ remotes: ['origin/main'], defaultRemote: 'origin/main' })
    const add = vi.spyOn(api, 'gitWorktreeAdd').mockRejectedValueOnce(new SidebarApiError('worktree-fetch', 'offline'))
      .mockResolvedValue({ path: '/wt' })
    const { container, root } = renderGitView()
    try {
      await flush()
      openMoreMenu()
      act(() => { labelledButton('Git worktrees…', 'Git Worktree…').click() })
      await flush()
      typeInto(document.querySelector<HTMLInputElement>('input[aria-label="New branch name"], input[aria-label="新分支名称"]')!, 'task')
      await act(async () => { labelledButton('Create', '新建').click() })
      expect(document.body.textContent).not.toMatch(/Create from cache|使用缓存创建/)
      await act(async () => { labelledButton('Retry fetch and create', '重试 Fetch 并创建').click() })
      expect(add).toHaveBeenCalledTimes(2)
      expect(add.mock.calls[1]).toEqual(add.mock.calls[0])
    } finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  // WHY: creating a Worktree is only useful once a conversation runs inside it;
  // the session must open on the path the host resolved, not the typed one.
  it('switches the current session to the new worktree after creating it', async () => {
    const add = vi.spyOn(api, 'gitWorktreeAdd').mockResolvedValue({ path: '/real/repo-worktrees/feat-x' })
    const open = vi.fn(async () => {})
    const { container, root } = renderGitView('/repo', open)
    try {
      await flush()
      openMoreMenu()
      act(() => { labelledButton('Git worktrees…', 'Git Worktree…').click() })
      await flush()
      typeInto(document.querySelector<HTMLInputElement>('input[aria-label="New branch name"], input[aria-label="新分支名称"]')!, 'feat-x')
      await act(async () => { labelledButton('Create', '新建').click(); await Promise.resolve() })
      await flush()

      expect(add).toHaveBeenCalledWith({ sessionId: 'session-1', cwd: '/repo' }, 'feat-x', 'feat-x', 'refs/heads/main', undefined)
      expect(open).toHaveBeenCalledWith('/real/repo-worktrees/feat-x')
      expect(document.querySelector('input[aria-label="New branch name"], input[aria-label="新分支名称"]')).toBeNull()
    } finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })

  // WHY: a removed Worktree's Workspace would linger in the left sidebar pointing at a missing directory.
  it('cleans up the Workspace at the path git removed after confirming', async () => {
    vi.spyOn(api, 'gitWorktrees').mockResolvedValue({ pathPrefix: '', entries: [
      { path: '/repo', head: 'a', branch: 'main', current: true, locked: false, prunable: false },
      { path: '/repo-worktrees/feat-x', head: 'b', branch: 'feat-x', current: false, locked: false, prunable: false },
    ] })
    const remove = vi.spyOn(api, 'gitWorktreeRemove').mockResolvedValue({ path: '/real/repo-worktrees/feat-x' })
    const removed = vi.fn(async () => {})
    const { container, root } = renderGitView('/repo', async () => {}, removed)
    try {
      await flush()
      openMoreMenu()
      act(() => { labelledButton('Git worktrees…', 'Git Worktree…').click() })
      await flush()
      const trash = [...document.querySelectorAll<HTMLButtonElement>('button[aria-label="Remove Worktree"], button[aria-label="删除 Worktree"]')].find(button => !button.disabled)!
      act(() => { trash.click() })
      await act(async () => { labelledButton('Remove Worktree', '删除 Worktree').click(); await Promise.resolve() })
      await flush()

      expect(remove).toHaveBeenCalledWith({ sessionId: 'session-1', cwd: '/repo' }, '/repo-worktrees/feat-x')
      expect(removed).toHaveBeenCalledWith('/real/repo-worktrees/feat-x')

      // "Merge and remove" takes the same cleanup after merging into the target.
      const merge = vi.spyOn(api, 'gitWorktreeMerge').mockResolvedValue({ ok: true })
      removed.mockClear()
      openMoreMenu()
      act(() => { labelledButton('Git worktrees…', 'Git Worktree…').click() })
      await flush()
      const mergeButton = [...document.querySelectorAll<HTMLButtonElement>('button[aria-label="Merge branch"], button[aria-label="合并分支"]')].find(button => !button.disabled)!
      act(() => { mergeButton.click() })
      await act(async () => { labelledButton('Merge and remove', '合并并删除').click(); await Promise.resolve() })
      await flush()

      expect(merge).toHaveBeenCalledWith({ sessionId: 'session-1', cwd: '/repo' }, '/repo', 'feat-x')
      expect(removed).toHaveBeenCalledWith('/real/repo-worktrees/feat-x')
    } finally {
      act(() => { root.unmount() })
      container.remove()
    }
  })
})
