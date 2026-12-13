/**
 * The diff content: one change opened from the git panel, like VSCode's diff
 * editor. A worktree ref loads the file's unified diff (`git diff`, staged or
 * not; untracked files — which git diff never covers — render as a full-file
 * addition from their content), a commit ref loads the commit's full patch
 * (`git.show`-style). The header carries a refresh button because staging or
 * discarding can change the content while it is open.
 */
import { useCallback, useEffect, useState } from 'react'
import { IconRefreshOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { SessionScope } from './api.ts'
import { api } from './api.ts'
import { diffTitle } from './navigation.ts'
import type { SidebarDiffRef } from './state.ts'
import { DiffView } from './DiffView.tsx'
import { t } from './locales.ts'
import css from './sidebar.module.css'

/** The loaded diff surface (untracked content rendered as a full addition). */
interface DiffData {
  diff: string
  untracked?: string
}

export function ReviewDiff({ diff, target, send, path, content }: {
  diff: string; target: string; send: (text: string) => Promise<void>; path?: string; content?: string
}) {
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit() {
    if (!notes.trim() || busy) return
    setBusy(true)
    setError('')
    try {
      await send(t('reviewPrompt') + '\n' + notes.trim())
      setNotes('')
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)) }
    finally { setBusy(false) }
  }
  return <>
    <DiffView diff={diff} untrackedPath={path} untrackedContent={content}
      onQuote={busy ? undefined : line => setNotes(current => current + (current ? '\n' : '') + '> ' + line + '\n')} />
    <div className={css.review}>
      <textarea disabled={busy} value={notes} aria-label={t('reviewHint')} placeholder={t('reviewHint')} rows={3}
        onChange={event => setNotes(event.target.value)} />
      {error && <div role="alert" className={css.gitError}>{error}</div>}
      <button type="button" className={css.gitLink} disabled={busy || !notes.trim()} onClick={() => void submit()}>{t('reviewSend', { target })}</button>
    </div>
  </>
}

export function DiffTab(props: { send: (text: string) => Promise<void>; sessionId: string; cwd: string | undefined; diff: SidebarDiffRef }) {
  const { sessionId, cwd, diff } = props
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [data, setData] = useState<DiffData | null>(null)
  const [tick, setTick] = useState(0)

  const refresh = useCallback((): void => { setTick(value => value + 1) }, [])

  useEffect(() => {
    let cancelled = false
    const scope: SessionScope = { sessionId, cwd }
    setLoading(true)
    setError(null)
    setData(null)
    const load = async (): Promise<void> => {
      try {
        if (diff.kind === 'commit') {
          const result = await api.gitCommitDiff(scope, diff.hashFull)
          if (!cancelled) setData({ diff: result.diff })
          return
        }
        if (diff.kind === 'range') {
          const result = await api.gitRangeDiff(scope, diff.from, diff.to, diff.mergeBase)
          if (!cancelled) setData({ diff: result.diff })
          return
        }
        let result = await api.gitDiff(scope, diff.path, diff.staged)
        if (result.diff === '') {
          // The requested side is empty — try the OTHER side once: the ref
          // may predate the staged-flag fix, or the change moved sides (a
          // file staged after its tab opened). Both sides empty means the
          // file genuinely has no text changes.
          const other = await api.gitDiff(scope, diff.path, !diff.staged)
          if (other.diff !== '') result = other
        }
        if (result.diff !== '') {
          if (!cancelled) setData({ diff: result.diff })
          return
        }
        // Empty diff: an untracked file (git diff never lists it) falls back
        // to a full-file addition; anything else is a genuine no-text-change.
        if (diff.untracked === true && !diff.staged) {
          const text = await api.fsRead(scope, diff.path)
          if (!cancelled) {
            setData(text.kind === 'text' ? { diff: '', untracked: text.content } : { diff: '' })
          }
          return
        }
        if (!cancelled) setData({ diff: '' })
      } catch (reason) {
        if (!cancelled) setError(reason instanceof Error ? reason.message : String(reason))
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void load()
    return () => { cancelled = true }
  }, [sessionId, cwd, diff, tick])

  return (
    <div className={css.gitDiffTab}>
      <div className={css.gitDiffTabHeader}>
        <span className={css.gitDiffTabTitle} title={diff.kind === 'worktree' ? diff.path : diffTitle(diff)}>
          {diff.kind === 'worktree' ? diff.path : diffTitle(diff)}
        </span>
        <button
          type="button"
          className={css.iconButton}
          aria-label={t('refresh')}
          title={t('refresh')}
          onClick={refresh}
        >
          <IconRefreshOutlineRegular size={14} />
        </button>
      </div>
      {loading && <div className={css.gitPlaceholder}>{t('loading')}</div>}
      {!loading && error !== null && <div className={css.gitError}>{t('diffLoadError')}: {error}</div>}
      {!loading && error === null && data !== null && (
        <>
          <ReviewDiff diff={data.diff} send={props.send} target={t('reviewCurrent')}
            path={data.untracked !== undefined && diff.kind === 'worktree' ? diff.path : undefined} content={data.untracked} />
          {data.diff === '' && data.untracked === undefined && (
            <div className={css.gitEmpty}>{t('diffEmpty')}</div>
          )}
        </>
      )}
    </div>
  )
}
