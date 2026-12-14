/** Register Git and per-change diff tabs with the built-in right sidebar. */
import { useMemo, useState, useSyncExternalStore } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-api-workspace-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { IconBranchOutlineRegular, IconUsersOutlineRegular, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import { sessionFileAddress } from '@deepseek-ai/dsh-util-workspace-path'
import { GitView } from './GitView.tsx'
import { DiffTab, ReviewDiff } from './DiffTab.tsx'
import { PendingProjectsAction, pickWorkspaceSession, type PendingProjectItem } from './PendingProjectsAction.tsx'
import { api, onGitMutated, type GitWorkspacePending } from './api.ts'
import { attachLocale, en, LOCALE_NS, t, zh } from './locales.ts'
import { parseDiffAddress, diffTitle } from './navigation.ts'
import { pathLabel } from './paths.ts'
import type { SidebarDiffRef } from './state.ts'
import css from './sidebar.module.css'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotMap {
    'conversation.session.header.actions': {
      kind: 'list'
      scope: 'session'
      owner: { children?: never }
    }
  }
}

export const inject = ['slots', 'locale', 'sidebarRightTabs', 'sessions', 'workspaces', 'uiWorkspace']

function sessionDirectory(session: { cwd?: string; projectionValues?: object } | undefined): string | undefined {
  const values = session?.projectionValues
  return values !== undefined && 'workingDirectory' in values && typeof values.workingDirectory === 'string'
    ? values.workingDirectory : session?.cwd
}

/** Mount independent views; every registration is released on plugin unload. */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(LOCALE_NS, { zh, en }))
  ctx.effect(() => {
    attachLocale(ctx.locale)
    return () => { attachLocale(undefined) }
  })
  ctx.effect(() => ctx.sidebarRightTabs.register({
    id: 'dsh-git-sidebar', kind: 'dsh-git', title: () => t('git'),
    guide: [{ id: 'git', order: 20, title: () => t('git'), description: () => t('gitGuideDesc'), icon: IconBranchOutlineRegular }],
  }))
  ctx.effect(() => ctx.sidebarRightTabs.register({
    id: 'dsh-git-sidebar/diff', kind: 'dsh-git-diff',
    patterns: ['dsh-resource://git-diff/**'],
    canOpen: address => parseDiffAddress(address) !== undefined,
    title: address => diffTitle(parseDiffAddress(address)!.diff),
  }))
  const useLanguage = () => useSyncExternalStore(
    listener => ctx.locale.subscribe(listener), () => ctx.locale.getSnapshot().active,
  )
  const promptFor = (sessionId: Parameters<typeof ctx.sessions.scope>[0]) => async (text: string) => {
    const scoped = ctx.sessions.scope(sessionId)
    const session = scoped === undefined ? undefined : ctx.sessions.sessionOf(scoped)
    if (session === undefined) throw new Error('session unavailable')
    const handle = session.beginSubmission({ mode: 'queue', text, attachments: [] })
    const result = await session.prompt([{ type: 'text', text }], 'queue', undefined, handle.requestId)
    if (!result.ok) throw new Error(result.error.message)
  }
  function GitBody(props: PropsRuntime<'sidebar.right.pane.tab'>) {
    useLanguage()
    const { sessionId, useSessions } = props
    const cwd = useSessions(state => sessionDirectory(state.byId[sessionId]))
    return <GitPanel key={JSON.stringify([sessionId, cwd])} {...props} />
  }
  function GitPanel({ sessionId, useSessions, useTabInfo }: PropsRuntime<'sidebar.right.pane.tab'>) {
    const cwd = useSessions(state => sessionDirectory(state.byId[sessionId]))
    const { tab } = useTabInfo()
    const [openDiff, setOpenDiff] = useState<SidebarDiffRef | null>(null)
    const scope = { sessionId, cwd }
    const [review, setReview] = useState<Awaited<ReturnType<typeof api.review>>>(null)
    const [feedback, setFeedback] = useState<'empty' | { error: string }>()
    const reviewAction = <>
      <div className={`${css.gitSectionHeader} ${css.reviewRow}`}>
        <button type="button" className={css.gitSectionToggle} aria-haspopup="dialog" onClick={() => {
          void api.review(sessionId).then(result => {
            setReview(result)
            setFeedback(result ? undefined : 'empty')
          }).catch(error => setFeedback({ error: String(error) }))
        }}>
          <IconUsersOutlineRegular size={14} />
          <span>{t('review')}</span>
        </button>
        <span className={css.gitSectionHint} role="status">{feedback === 'empty' && t('noReview')}</span>
        {feedback && feedback !== 'empty' && <div className={css.gitError} role="alert">{feedback.error}</div>}
      </div>
      <Modal open={!!review} onClose={() => setReview(null)} title={t('review')} closeLabel={t('close')}
        className={css.gitDiffModal} contentClassName={css.gitDiffModalContent}>
        {review && <div className={css.gitDiffTab}>
          {review.truncated && <span>{t('partialReview')}</span>}
          <ReviewDiff key={review.token} diff={review.diff} target={review.name}
            send={async text => { await api.sendReview(sessionId, review.token, text); setReview(null) }} />
        </div>}
      </Modal>
    </>
    return <>
      <GitView
      reviewAction={reviewAction}
      scope={scope}
      onOpenDiff={seed => { if (seed.diff !== undefined) setOpenDiff(seed.diff) }}
      onOpenFile={async path => {
        const result = await api.gitPath(scope, path)
        tab.actions.openResource(sessionFileAddress(sessionId, result.path))
      }}
      onPrompt={promptFor(sessionId)}
      onOpenWorktree={async path => {
        // Returns the existing Workspace. Its session list, not a cwd match, decides reuse:
        // archived sessions and those of a removed Workspace keep their cwd but appear in no Workspace.
        const workspace = await ctx.workspaces.create({ path })
        const { byId } = ctx.sessions.list.getSnapshot()
        const existing = workspace.sessionIds.find(id => byId[id]?.origin !== 'subagent')
        if (existing !== undefined) { ctx.uiWorkspace.openSession(existing); return }
        const id = await ctx.sessions.create({ workspaceId: workspace.workspaceId })
        ctx.uiWorkspace.openSession(id)
      }}
      onWorktreeRemoved={async path => {
        // Like the host's own Workspace removal: only the registration goes, its Sessions stay on disk.
        const workspace = ctx.workspaces.list.getSnapshot().items.find(item => item.path === path)
        if (workspace !== undefined) await ctx.workspaces.delete(workspace.workspaceId)
      }}
    />
      <Modal open={openDiff !== null} onClose={() => { setOpenDiff(null) }} title={t('viewDiff')} closeLabel={t('close')}
        className={css.gitDiffModal} contentClassName={css.gitDiffModalContent}>
        {openDiff !== null && <DiffTab key={sessionId} send={promptFor(sessionId)} sessionId={sessionId} cwd={cwd} diff={openDiff} />}
      </Modal>
    </>
  }
  function DiffBody({ sessionId, useSessions, useTabInfo }: PropsRuntime<'sidebar.right.pane.tab'>) {
    useLanguage()
    const cwd = useSessions(state => sessionDirectory(state.byId[sessionId]))
    const { tab } = useTabInfo()
    const value = useMemo(() => parseDiffAddress(tab.navigation.address), [tab.navigation.address])
    if (value === undefined || value.sessionId !== sessionId) return <p>{t('diffLoadError')}</p>
    return <DiffTab key={sessionId} send={promptFor(sessionId)} sessionId={sessionId} cwd={cwd} diff={value.diff} />
  }
  ctx.effect(() => {
    // ponytail: these host rows have no icon slot; recheck this DOM seam if the host changes its row markup.
    // Main checkout path for linked Worktrees, null for everything else.
    const mainByPath = new Map<string, string | null>()
    const checking = new Set<string>()
    const rowSelector = '[data-row-key^="workspace:"]'
    let live = true
    // Main checkouts already folded once on this page: they start folded, then follow the user's own toggles.
    const folded = new Set<string>()
    const clearNesting = (section: HTMLElement) => {
      if (section.hasAttribute('data-git-worktree-child')) section.hidden = false
      section.removeAttribute('data-git-worktree-child')
      section.removeAttribute('data-git-worktree-open')
      section.removeAttribute('data-git-worktree-last')
      section.style.removeProperty('order')
    }
    // ponytail: nesting is visual only (flex `order`), so DOM order still drives drag targets and the host's
    // tree semantics, and a host reorder glides to the stale order then snaps; it applies only to top-level groups
    // ("By workspace") whose main checkout is itself a Workspace. Folding the main group hides its Worktree groups.
    const nest = (sectionById: Map<string, HTMLElement>, pathById: Map<string, string>, idByPath: Map<string, string>) => {
      const nested = new Set<Element>()
      const worktreesOf = new Map<HTMLElement, HTMLElement[]>()
      for (const [id, section] of sectionById) {
        const main = mainByPath.get(pathById.get(id)!)
        const parent = typeof main === 'string' ? sectionById.get(idByPath.get(main) ?? '') : undefined
        if (parent === undefined || parent.parentElement !== section.parentElement) { clearNesting(section); continue }
        section.setAttribute('data-git-worktree-child', '')
        // A Worktree sorts right after its main checkout; equal orders keep sibling Worktrees in host order.
        section.style.order = String(2 * [...parent.parentElement!.children].indexOf(parent) + 1)
        nested.add(parent.parentElement!)
        worktreesOf.set(parent, [...worktreesOf.get(parent) ?? [], section])
      }
      for (const [parent, worktrees] of worktreesOf) {
        const row = parent.querySelector<HTMLElement>(rowSelector)!
        const key = row.dataset.rowKey!
        if (!folded.has(key)) {
          folded.add(key)
          if (row.getAttribute('aria-expanded') === 'true') row.click()
        }
        const open = row.getAttribute('aria-expanded') !== 'false'
        parent.toggleAttribute('data-git-worktree-open', open)
        worktrees.forEach((section, index) => {
          section.hidden = !open
          section.toggleAttribute('data-git-worktree-last', index === worktrees.length - 1)
        })
      }
      for (const tree of document.querySelectorAll<HTMLElement>('[data-git-worktree-tree]')) {
        if (nested.has(tree)) continue
        tree.removeAttribute('data-git-worktree-tree')
        for (const section of tree.children) if (section instanceof HTMLElement) clearNesting(section)
      }
      for (const tree of nested) {
        tree.setAttribute('data-git-worktree-tree', '')
        ;[...tree.children].forEach((section, index) => {
          if (section instanceof HTMLElement && !section.hasAttribute('data-git-worktree-child')) section.style.order = String(2 * index)
        })
      }
    }
    const sync = () => {
      const workspaces = ctx.workspaces.list.getSnapshot().items
      const pathById = new Map<string, string>(workspaces.map(workspace => [workspace.workspaceId, workspace.path]))
      const idByPath = new Map<string, string>(workspaces.map(workspace => [workspace.path, workspace.workspaceId]))
      const sectionById = new Map<string, HTMLElement>()
      for (const row of document.querySelectorAll<HTMLElement>(rowSelector)) {
        const id = row.dataset.rowKey!.slice('workspace:'.length)
        // The top-level group this row heads; a group nested by the host's tree view finds its ancestor's header first.
        const section = row.closest<HTMLElement>('[role="tree"] > *')
        if (section !== null && section.querySelector(rowSelector) === row && pathById.has(id)) sectionById.set(id, section)
        const folder = row.firstElementChild
        if (!(folder instanceof HTMLElement)) continue
        const path = pathById.get(id)
        if (path !== undefined && typeof mainByPath.get(path) === 'string') {
          folder.setAttribute('data-git-worktree-folder', '')
          folder.setAttribute('role', 'img')
          folder.setAttribute('aria-label', t('worktreeMark'))
          folder.setAttribute('title', t('worktreeMark'))
        } else if (folder.hasAttribute('data-git-worktree-folder')) {
          folder.removeAttribute('data-git-worktree-folder')
          folder.removeAttribute('role')
          folder.removeAttribute('aria-label')
          folder.removeAttribute('title')
        }
      }
      nest(sectionById, pathById, idByPath)
      for (const { path } of workspaces) {
        if (mainByPath.has(path) || checking.has(path)) continue
        checking.add(path)
        void api.gitWorktreeLinked(path).then(({ main }) => { mainByPath.set(path, main ?? null) }, () => { mainByPath.set(path, null) })
          .finally(() => { checking.delete(path); if (live) sync() })
      }
    }
    const observer = new MutationObserver(records => {
      if (records.some(record => (record.target instanceof Element && record.target.closest(rowSelector) !== null)
        || [...record.addedNodes].some(node => node instanceof Element && (node.matches(rowSelector) || node.querySelector(rowSelector) !== null)))) sync()
    })
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-expanded'] })
    const unsubscribeWorkspaces = ctx.workspaces.list.subscribe(sync)
    const unsubscribeLocale = ctx.locale.subscribe(sync)
    sync()
    return () => {
      live = false
      observer.disconnect()
      unsubscribeWorkspaces()
      unsubscribeLocale()
      nest(new Map(), new Map(), new Map())
      for (const folder of document.querySelectorAll('[data-git-worktree-folder]')) {
        folder.removeAttribute('data-git-worktree-folder')
        folder.removeAttribute('role')
        folder.removeAttribute('aria-label')
        folder.removeAttribute('title')
      }
    }
  })
  function GitTitle() { useLanguage(); return <><IconBranchOutlineRegular size={16} /> {t('git')}</> }
  const pendingListeners = new Set<() => void>()
  let pendingSnapshot: { byPath: ReadonlyMap<string, GitWorkspacePending>; refreshing: boolean } = {
    byPath: new Map(), refreshing: false,
  }
  const emitPending = (next: typeof pendingSnapshot) => {
    pendingSnapshot = next
    for (const listener of pendingListeners) listener()
  }
  const subscribePending = (listener: () => void) => {
    pendingListeners.add(listener)
    return () => { pendingListeners.delete(listener) }
  }
  let pendingSeq = 0
  let lastRefreshAt = 0
  let pendingLive = true
  const refreshPending = () => {
    const paths = ctx.workspaces.list.getSnapshot().items.map(item => item.path).filter(Boolean)
    if (paths.length === 0) {
      pendingSeq += 1
      if (pendingSnapshot.byPath.size > 0 || pendingSnapshot.refreshing) emitPending({ byPath: new Map(), refreshing: false })
      return
    }
    const seq = ++pendingSeq
    lastRefreshAt = Date.now()
    emitPending({ byPath: pendingSnapshot.byPath, refreshing: true })
    void api.gitWorkspacePending(paths).then(({ items }) => {
      if (!pendingLive || seq !== pendingSeq) return
      emitPending({ byPath: new Map(items.map(item => [item.path, item])), refreshing: false })
    }, () => {
      if (!pendingLive || seq !== pendingSeq) return
      emitPending({ byPath: pendingSnapshot.byPath, refreshing: false })
    })
  }
  ctx.effect(() => {
    pendingLive = true
    let knownPaths = ''
    const checkPaths = () => {
      const joined = ctx.workspaces.list.getSnapshot().items.map(item => item.path).join('\0')
      if (joined !== knownPaths) {
        knownPaths = joined
        refreshPending()
      }
    }
    const onFocusOrVisible = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      if (Date.now() - lastRefreshAt >= 5_000) refreshPending()
    }
    const unsubscribeWorkspaces = ctx.workspaces.list.subscribe(checkPaths)
    const unsubscribeMutations = onGitMutated(refreshPending)
    if (typeof window !== 'undefined') window.addEventListener('focus', onFocusOrVisible)
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onFocusOrVisible)
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      refreshPending()
    }, 30_000)
    checkPaths()
    return () => {
      pendingLive = false
      clearInterval(timer)
      if (typeof window !== 'undefined') window.removeEventListener('focus', onFocusOrVisible)
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onFocusOrVisible)
      unsubscribeMutations()
      unsubscribeWorkspaces()
    }
  })
  function PendingHeaderAction({ sessionId, useSessions }: PropsRuntime<'conversation.session.header.actions'>) {
    useLanguage()
    const { byPath, refreshing } = useSyncExternalStore(subscribePending, () => pendingSnapshot)
    const workspaceItems = useSyncExternalStore(
      listener => ctx.workspaces.list.subscribe(listener),
      () => ctx.workspaces.list.getSnapshot().items,
    )
    const sessionsById = useSessions(state => state.byId)
    const currentCwd = sessionDirectory(sessionsById[sessionId])
    const items = useMemo<PendingProjectItem[]>(() => {
      const rows: PendingProjectItem[] = []
      for (const workspace of workspaceItems) {
        const status = byPath.get(workspace.path)
        if (status === undefined || (status.uncommitted === 0 && status.unpushed === 0)) continue
        const target = pickWorkspaceSession(workspace, sessionsById, sessionId)
        const current = workspace.sessionIds.includes(sessionId) || (currentCwd !== undefined && currentCwd === workspace.path)
        rows.push({
          workspaceId: workspace.workspaceId,
          title: workspace.title || pathLabel(workspace.path),
          path: workspace.path,
          branch: status.branch,
          uncommitted: status.uncommitted,
          unpushed: status.unpushed,
          sessionId: target?.id,
          sessionTitle: target?.displayTitle,
          current,
        })
      }
      return rows
    }, [workspaceItems, byPath, sessionsById, sessionId, currentCwd])
    const openProjectSession = async (item: PendingProjectItem) => {
      const workspace = ctx.workspaces.list.getSnapshot().items.find(entry => entry.workspaceId === item.workspaceId)
      if (workspace === undefined) return
      const { byId } = ctx.sessions.list.getSnapshot()
      const target = pickWorkspaceSession(workspace, byId, sessionId)
      if (target !== undefined) {
        ctx.uiWorkspace.openSession(target.id)
        return
      }
      const created = await ctx.sessions.create({ workspaceId: workspace.workspaceId })
      ctx.uiWorkspace.openSession(created)
    }
    return (
      <PendingProjectsAction
        items={items}
        workspaces={workspaceItems}
        refreshing={refreshing}
        onRefresh={refreshPending}
        onOpen={openProjectSession}
      />
    )
  }
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
    { name: 'sidebar.right.pane.tab', key: 'dsh-git-sidebar' }, GitBody,
  )))
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
    { name: 'sidebar.right.pane.tab', key: 'dsh-git-sidebar/diff' }, DiffBody,
  )))
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register(
    { name: 'sidebar.right.pane.tab.title', key: 'dsh-git-sidebar' }, GitTitle,
  )))
  ctx.effect(() => ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register(
    { name: 'conversation.session.header.actions', id: 'dsh-git-sidebar/pending-projects', order: 20 },
    PendingHeaderAction,
  )))
}
