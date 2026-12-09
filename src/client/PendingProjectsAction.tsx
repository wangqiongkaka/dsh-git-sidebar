/** Header action showing projects with uncommitted or unpushed Git changes. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import clsx from 'clsx'
import {
  IconBranchOutlineRegular, IconEllipsisOutlineRegular, IconRefreshOutlineRegular, Menu, MenuSurface,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { t } from './locales.ts'
import { pathLabel } from './paths.ts'
import css from './sidebar.module.css'

const ignoreKey = 'dsh-git-sidebar:pending-ignored-workspaces'

function readIgnored(): string | null {
  try {
    return window.localStorage.getItem(ignoreKey)
  } catch {
    return null
  }
}

function ignoredIds(raw: string | null): string[] {
  try {
    const ids: unknown = JSON.parse(raw ?? '[]')
    if (Array.isArray(ids)) return ids.filter((id): id is string => typeof id === 'string')
  } catch {
    // A malformed browser preference should not hide any pending changes.
  }
  return []
}

function subscribeIgnored(onChange: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === ignoreKey || event.key === null) onChange()
  }
  window.addEventListener('storage', onStorage)
  window.addEventListener(ignoreKey, onChange)
  return () => {
    window.removeEventListener('storage', onStorage)
    window.removeEventListener(ignoreKey, onChange)
  }
}

export interface WorkspaceSessionCandidate {
  id: string
  displayTitle?: string
  origin?: string
  blank?: boolean
  updatedAt?: number
}

export interface PendingProjectItem {
  workspaceId: string
  title: string
  path: string
  branch?: string
  uncommitted: number
  unpushed: number
  sessionId?: string
  sessionTitle?: string
  current: boolean
}

export interface PendingProjectsActionProps {
  items: readonly PendingProjectItem[]
  workspaces: readonly { workspaceId: string; title?: string; path: string }[]
  refreshing: boolean
  onRefresh: () => void
  onOpen: (item: PendingProjectItem) => Promise<void> | void
}

/**
 * Pick the session to enter when clicking a project row:
 * keep the current session if it already belongs to the workspace;
 * otherwise choose the most recently updated non-subagent non-blank session,
 * falling back to the first non-subagent (blank) session.
 */
export function pickWorkspaceSession<T extends WorkspaceSessionCandidate>(
  workspace: { sessionIds: readonly string[] },
  byId: Readonly<Record<string, T | undefined>>,
  currentSessionId?: string,
): T | undefined {
  if (currentSessionId !== undefined && workspace.sessionIds.includes(currentSessionId)) {
    const current = byId[currentSessionId]
    if (current !== undefined && current.origin !== 'subagent') return current
  }
  const candidates: T[] = []
  for (const id of workspace.sessionIds) {
    const summary = byId[id]
    if (summary !== undefined && summary.origin !== 'subagent') candidates.push(summary)
  }
  const active = candidates.filter(summary => summary.blank !== true)
  if (active.length === 0) return candidates[0]
  let best = active[0]!
  for (let i = 1; i < active.length; i += 1) {
    if ((active[i]!.updatedAt ?? 0) > (best.updatedAt ?? 0)) best = active[i]!
  }
  return best
}

export function PendingProjectsAction({ items, workspaces, refreshing, onRefresh, onOpen }: PendingProjectsActionProps) {
  const anchor = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const undo = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [openingId, setOpeningId] = useState<string | null>(null)
  const [menuId, setMenuId] = useState<string | null>(null)
  const [lastIgnored, setLastIgnored] = useState<PendingProjectItem | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [position, setPosition] = useState<{ top: number; left: number; width: number } | null>(null)
  const stored = useSyncExternalStore(subscribeIgnored, readIgnored, () => null)
  const excluded = useMemo(() => new Set(ignoredIds(stored)), [stored])
  const visible = items.filter(item => !excluded.has(item.workspaceId))
  const ignored = workspaces.filter(workspace => excluded.has(workspace.workspaceId))
  const count = visible.length
  const hasEntry = count > 0 || ignored.length > 0
  const notice = lastIgnored !== null && excluded.has(lastIgnored.workspaceId) ? lastIgnored : null

  useEffect(() => {
    if (!hasEntry && open) setOpen(false)
  }, [hasEntry, open])

  useLayoutEffect(() => {
    if (open && hasEntry) panel.current?.focus()
  }, [open, hasEntry])

  useEffect(() => {
    if (notice !== null) undo.current?.focus()
  }, [notice])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target
      if (target instanceof Element && !anchor.current?.contains(target) && !panel.current?.contains(target)
        && target.closest(`.${css.pendingMenu}`) === null) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        setOpen(false)
        anchor.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  useLayoutEffect(() => {
    if (!open) { setPosition(null); return }
    const place = () => {
      const button = anchor.current
      if (button === null) return
      const rect = button.getBoundingClientRect()
      const margin = 12
      const viewportW = document.documentElement.clientWidth || window.innerWidth || 1024
      const viewportH = document.documentElement.clientHeight || window.innerHeight || 768
      const width = Math.min(380, Math.max(240, viewportW - margin * 2))
      const left = Math.max(margin, Math.min(rect.left, viewportW - width - margin))
      const top = Math.min(rect.bottom + 8, Math.max(margin, viewportH - 180))
      setPosition({ top, left, width })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open, count])

  if (!hasEntry) return null

  const Surface = MenuSurface ?? 'div'
  const label = count > 0 ? t('pendingProjectsAria', { count }) : t('pendingProjects')

  const toggle = () => {
    const next = !open
    setError(null)
    setMenuId(null)
    setLastIgnored(null)
    setOpen(next)
    if (next) onRefresh()
  }

  const updateIgnored = (id: string, ignore: boolean) => {
    const ids = new Set(ignoredIds(readIgnored()))
    if (ignore) ids.add(id)
    else ids.delete(id)
    try {
      window.localStorage.setItem(ignoreKey, JSON.stringify([...ids]))
    } catch {
      setError(t('pendingIgnoreSaveFailed'))
      return false
    }
    setError(null)
    window.dispatchEvent(new Event(ignoreKey))
    return true
  }

  const restore = (id: string) => {
    if (!updateIgnored(id, false)) return
    if (lastIgnored?.workspaceId === id) setLastIgnored(null)
    panel.current?.focus()
    onRefresh()
  }

  const handleOpen = async (item: PendingProjectItem) => {
    setOpeningId(item.workspaceId)
    setError(null)
    try {
      await onOpen(item)
      setOpen(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setOpeningId(null)
    }
  }

  return (
    <div className={css.pendingRoot} data-git-pending-action="">
      <button
        ref={anchor}
        type="button"
        className={css.pendingTrigger}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={label}
        onClick={toggle}
      >
        <IconBranchOutlineRegular size={14} className={css.pendingTriggerIcon} />
        <span className={css.pendingTriggerLabel}>{t('pendingProjects')}</span>
        {count > 0 && <span className={css.pendingTriggerCount}>{count}</span>}
      </button>
      {open && createPortal(
        <Surface
          ref={panel}
          className={css.pendingPanel}
          role="dialog"
          tabIndex={-1}
          aria-label={t('pendingProjectsTitle')}
          style={position === null ? undefined : { top: position.top, left: position.left, width: position.width }}
        >
          <div className={css.pendingHead}>
            <span className={css.pendingHeadTitle}>{t('pendingProjectsTitle')}</span>
            {count > 0 && <span className={css.pendingHeadCount}>{count}</span>}
            <button
              type="button"
              className={clsx(css.iconButton, css.pendingRefresh)}
              aria-label={t('refresh')}
              title={t('refresh')}
              disabled={refreshing}
              onClick={onRefresh}
            >
              <IconRefreshOutlineRegular size={14} className={refreshing ? css.pendingSpin : undefined} />
            </button>
          </div>
          {error !== null && <div className={css.pendingError} role="alert">{error}</div>}
          {notice !== null && (
            <div className={css.pendingMessage}>
              <span role="status">{t('pendingIgnoredNotice', { name: notice.title })}</span>
              <button ref={undo} className={clsx(css.gitLink, css.pendingTextAction)} type="button" onClick={() => { restore(notice.workspaceId) }}>
                {t('pendingUndoIgnore')}
              </button>
            </div>
          )}
          {count === 0 && <div className={css.pendingMessage}>{t('pendingNoVisible')}</div>}
          <div className={css.pendingList} role="list" hidden={count === 0}>
            {visible.map(item => (
              <div key={item.workspaceId} role="listitem" className={css.pendingItem}>
                <button
                  type="button"
                  className={css.pendingRow}
                  disabled={openingId === item.workspaceId}
                  title={item.path}
                  onClick={() => { void handleOpen(item) }}
                >
                  <span className={css.pendingRowTop}>
                    <span className={css.pendingTitleWrap}>
                      <span className={css.pendingTitle}>{item.title}</span>
                      {item.current && <span className={css.pendingCurrent}>{t('worktreeCurrent')}</span>}
                    </span>
                    <span className={css.pendingCounts}>
                      {item.uncommitted > 0 && (
                        <span className={clsx(css.pendingPill, css.pendingUncommitted)}>
                          {t('pendingUncommitted', { count: item.uncommitted })}
                        </span>
                      )}
                      {item.unpushed > 0 && (
                        <span className={clsx(css.pendingPill, css.pendingUnpushed)}>
                          {t('pendingUnpushed', { count: item.unpushed })}
                        </span>
                      )}
                    </span>
                  </span>
                  <span className={css.pendingMeta}>
                    {item.branch !== undefined && item.branch !== '' && (
                      <span className={css.pendingBranch}>{item.branch}</span>
                    )}
                    <span className={css.pendingSession}>
                      {item.sessionTitle ?? t('pendingNewSession')}
                    </span>
                  </span>
                </button>
                <Menu
                  open={menuId === item.workspaceId}
                  onClose={() => { setMenuId(null) }}
                  items={[{ id: 'ignore', label: t('pendingIgnoreWorkspace') }]}
                  onSelect={() => {
                    setMenuId(null)
                    if (updateIgnored(item.workspaceId, true)) setLastIgnored(item)
                  }}
                  align="end"
                  portal
                  compact
                  autoFocus
                  listClassName={css.pendingMenu}
                  anchor={(
                    <button
                      type="button"
                      className={clsx(css.iconButton, css.pendingRowAction)}
                      aria-label={t('pendingWorkspaceActions', { name: item.title })}
                      aria-haspopup="menu"
                      aria-expanded={menuId === item.workspaceId}
                      disabled={openingId === item.workspaceId}
                      onClick={() => { setMenuId(id => id === item.workspaceId ? null : item.workspaceId) }}
                    >
                      <IconEllipsisOutlineRegular size={16} />
                    </button>
                  )}
                />
              </div>
            ))}
          </div>
          {ignored.length > 0 && (
            <details className={css.pendingIgnored}>
              <summary>{t('pendingIgnored', { count: ignored.length })}</summary>
              <ul className={css.pendingIgnoredList}>
                {ignored.map(workspace => {
                  const name = workspace.title || pathLabel(workspace.path)
                  return (
                    <li key={workspace.workspaceId} className={css.pendingIgnoredRow}>
                      <span title={workspace.path}>{name}</span>
                      <button
                        type="button"
                        className={clsx(css.gitLink, css.pendingTextAction)}
                        aria-label={t('pendingRestoreWorkspace', { name })}
                        onClick={() => { restore(workspace.workspaceId) }}
                      >
                        {t('pendingRestore')}
                      </button>
                    </li>
                  )
                })}
              </ul>
            </details>
          )}
        </Surface>,
        document.body,
      )}
    </div>
  )
}
