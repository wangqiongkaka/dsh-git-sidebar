/** Header action showing projects with uncommitted or unpushed Git changes. */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import clsx from 'clsx'
import {
  IconBranchOutlineRegular, IconRefreshOutlineRegular, MenuSurface, useDismissOnOutsidePointer,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { t } from './locales.ts'
import css from './sidebar.module.css'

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

export function PendingProjectsAction({ items, refreshing, onRefresh, onOpen }: PendingProjectsActionProps) {
  const anchor = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [openingId, setOpeningId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [position, setPosition] = useState<{ top: number; left: number; width: number } | null>(null)

  useDismissOnOutsidePointer(anchor, open, setOpen, panel)

  useEffect(() => {
    if (items.length === 0 && open) setOpen(false)
  }, [items.length, open])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
        anchor.current?.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => { document.removeEventListener('keydown', onKeyDown) }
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
  }, [open, items.length])

  if (items.length === 0) return null

  const Surface = MenuSurface ?? 'div'
  const label = t('pendingProjectsAria', { count: items.length })

  const toggle = () => {
    const next = !open
    setError(null)
    setOpen(next)
    if (next) onRefresh()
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
        <span className={css.pendingTriggerCount}>{items.length}</span>
      </button>
      {open && createPortal(
        <Surface
          ref={panel}
          className={css.pendingPanel}
          role="dialog"
          aria-label={t('pendingProjectsTitle')}
          style={position === null ? undefined : { top: position.top, left: position.left, width: position.width }}
        >
          <div className={css.pendingHead}>
            <span className={css.pendingHeadTitle}>{t('pendingProjectsTitle')}</span>
            <span className={css.pendingHeadCount}>{items.length}</span>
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
          <div className={css.pendingList} role="list">
            {items.map(item => (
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
              </div>
            ))}
          </div>
        </Surface>,
        document.body,
      )}
    </div>
  )
}
