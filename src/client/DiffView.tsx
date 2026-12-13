/**
 * The real diff surface for the git panel: parses the host's unified diff
 * text (`git diff` / `git show`) and renders it VSCode-style — per-file
 * sections with hunks (`@@ -a,b +c,d @@` headers), old/new line-number
 * gutters, and aligned context / deleted / added rows with source syntax
 * highlighting through DSH tokens. Untracked files produce no `git diff`
 * output, so the caller can pass their content as a full-file addition.
 *
 * The parser is a pure function (`parseUnifiedDiff`) so the interesting
 * cases are unit-tested without a DOM.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { languageForPath, useCodeHighlighter, type CodeHighlighter, type HighlightSpan } from '@deepseek-ai/dsh-client-ui-primitives'
import { t } from './locales.ts'
import css from './sidebar.module.css'

/** One rendered diff line. */
export interface DiffLine {
  kind: 'ctx' | 'del' | 'add' | 'meta'
  /** The line content without its diff marker ('' for the no-newline marker). */
  text: string
  /** Old-side line number (null for pure additions / metadata). */
  oldNum: number | null
  /** New-side line number (null for pure deletions / metadata). */
  newNum: number | null
}

/** One parsed hunk. */
export interface DiffHunk {
  /** The old-side start line (`-a[,b]`). */
  oldStart: number
  /** The new-side start line (`+c[,d]`). */
  newStart: number
  /** The section text after the trailing `@@` (may be empty). */
  header: string
  lines: DiffLine[]
}

/** One parsed file section of a unified diff. */
export interface DiffFile {
  /** The `---` path verbatim ('/dev/null' for a new file). */
  oldPath: string
  /** The `+++` path verbatim ('/dev/null' for a deleted file). */
  newPath: string
  /** The file changed with binary content: no hunks to draw. */
  binary: boolean
  hunks: DiffHunk[]
}

/** The parsed unified diff. */
export interface ParsedDiff {
  files: DiffFile[]
}

export interface SplitDiffLine {
  old: DiffLine | null
  new: DiffLine | null
  meta?: string
}

type DisplayRow = { key: string; file: DiffFile; fileIndex: number; type: 'path' | 'hunk' | 'line'; hunk?: DiffHunk; line?: SplitDiffLine }
type Highlights = Record<'old' | 'new', Map<DiffLine, readonly HighlightSpan[]>>

function highlightedSide(rows: DisplayRow[], side: 'old' | 'new', highlighter: CodeHighlighter): Highlights['old'] {
  const result = new Map<DiffLine, readonly HighlightSpan[]>()
  const hunks = new Map<DiffHunk, DiffLine[]>()
  for (const row of rows) {
    const line = row.line?.[side]
    if (row.hunk === undefined || line === undefined || line === null) continue
    if (!hunks.has(row.hunk)) hunks.set(row.hunk, [])
    hunks.get(row.hunk)!.push(line)
  }
  for (const lines of hunks.values()) {
    const spans = highlighter(lines.map(line => line.text).join('\n'))
    if (spans !== undefined) lines.forEach((line, index) => { result.set(line, spans[index] ?? []) })
  }
  return result
}

function DiffFileRows({ file, rows, renderRow }: { file: DiffFile; rows: DisplayRow[]; renderRow: (row: DisplayRow, highlights: Highlights) => ReactNode }) {
  const path = displayPath(file.newPath === '/dev/null' ? file.oldPath : file.newPath)
  const highlighter = useCodeHighlighter(languageForPath(path))
  const highlights = useMemo<Highlights>(() => ({
    old: highlightedSide(rows, 'old', highlighter),
    new: highlightedSide(rows, 'new', highlighter),
  }), [rows, highlighter])
  return <>{rows.map(row => renderRow(row, highlights))}</>
}

/** Parse the hunk header `@@ -a[,b] +c[,d] @@ section` (section may contain '@@'). */
function parseHunkHeader(line: string): { oldStart: number; newStart: number; header: string } | null {
  const match = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/.exec(line)
  if (match === null) return null
  return { oldStart: Number(match[1]), newStart: Number(match[3]), header: match[5] ?? '' }
}

/**
 * Parse `git diff --no-color` output into file sections and hunks. Rows
 * outside a file section (leading noise) and metadata rows between the
 * `diff --git`/`---`/`+++` headers and the first hunk (index lines, mode
 * changes, rename/similarity lines) are skipped; a section that never
 * reaches a hunk (a mode/rename-only change) stays hunkless so the caller
 * can still draw its path.
 */
export function parseUnifiedDiff(text: string): ParsedDiff {
  const files: DiffFile[] = []
  let current: DiffFile | null = null
  let inHunk = false
  let hunk: DiffHunk | null = null
  let oldNum = 0
  let newNum = 0
  const flushHunk = (): void => {
    if (current !== null && hunk !== null) current.hunks.push(hunk)
    hunk = null
    inHunk = false
  }
  for (const raw of text.split('\n')) {
    if (raw.startsWith('diff --git ')) {
      flushHunk()
      current = { oldPath: '', newPath: '', binary: false, hunks: [] }
      files.push(current)
      continue
    }
    if (current === null) continue
    if (raw.startsWith('Binary files ') || raw === 'GIT binary patch') {
      flushHunk()
      current.binary = true
      continue
    }
    if (raw.startsWith('--- ')) {
      flushHunk()
      current.oldPath = raw.slice(4)
      continue
    }
    if (raw.startsWith('+++ ')) {
      current.newPath = raw.slice(4)
      continue
    }
    const header = parseHunkHeader(raw)
    if (header !== null) {
      flushHunk()
      hunk = { oldStart: header.oldStart, newStart: header.newStart, header: header.header, lines: [] }
      oldNum = header.oldStart
      newNum = header.newStart
      inHunk = true
      continue
    }
    if (!inHunk || hunk === null) continue
    const marker = raw[0]
    if (marker === '\\') {
      // `\ No newline at end of file`: metadata attached to the previous row.
      hunk.lines.push({ kind: 'meta', text: raw.slice(1), oldNum: null, newNum: null })
      continue
    }
    if (marker === ' ') {
      hunk.lines.push({ kind: 'ctx', text: raw.slice(1), oldNum, newNum })
      oldNum += 1
      newNum += 1
    } else if (marker === '-') {
      hunk.lines.push({ kind: 'del', text: raw.slice(1), oldNum, newNum: null })
      oldNum += 1
    } else if (marker === '+') {
      hunk.lines.push({ kind: 'add', text: raw.slice(1), oldNum: null, newNum })
      newNum += 1
    } else {
      // Not a diff line (a hunk can never contain one): stop the hunk.
      flushHunk()
    }
  }
  flushHunk()
  return { files }
}

/** Align each contiguous delete/add block into old/new rows for split display. */
export function alignDiffLines(lines: DiffLine[]): SplitDiffLine[] {
  const rows: SplitDiffLine[] = []
  let deleted: DiffLine[] = []
  let added: DiffLine[] = []
  const flush = (): void => {
    for (let index = 0; index < Math.max(deleted.length, added.length); index += 1) {
      rows.push({ old: deleted[index] ?? null, new: added[index] ?? null })
    }
    deleted = []
    added = []
  }
  for (const line of lines) {
    if (line.kind === 'del') {
      if (added.length > 0) flush()
      deleted.push(line)
    } else if (line.kind === 'add') {
      added.push(line)
    } else {
      flush()
      if (line.kind === 'meta') rows.push({ old: null, new: null, meta: line.text })
      else rows.push({ old: line, new: line })
    }
  }
  flush()
  return rows
}

/** Build the untracked-file shape: one file, one hunk of pure additions. */
function untrackedFile(path: string, content: string): DiffFile {
  const lines: DiffLine[] = []
  const body = content.endsWith('\n') ? content.slice(0, -1) : content
  if (body !== '') {
    let num = 1
    for (const line of body.split('\n')) {
      lines.push({ kind: 'add', text: line, oldNum: null, newNum: num })
      num += 1
    }
  }
  return { oldPath: '/dev/null', newPath: `b/${path}`, binary: false, hunks: [{ oldStart: 0, newStart: 1, header: '', lines }] }
}

/** Strip the `a/` / `b/` prefix git puts on diff paths (not on /dev/null). */
function displayPath(path: string): string {
  if (path === '/dev/null') return path
  if (path.startsWith('a/') || path.startsWith('b/')) return path.slice(2)
  return path
}

/** The file header badge: added / deleted / renamed / binary ('' for a plain edit). */
function fileTag(file: DiffFile): string | null {
  if (file.binary) return t('diffBinary')
  if (file.oldPath === '/dev/null') return t('diffAdded')
  if (file.newPath === '/dev/null') return t('diffDeleted')
  const oldPath = displayPath(file.oldPath)
  const newPath = displayPath(file.newPath)
  if (oldPath !== newPath) return t('diffRenamed')
  return null
}

/** Cap the flattened rows like DiffBlock: head + tail, expand button between. */
const MAX_DIFF_ROWS = 500

const TEST_PATH = /(^|\/)(?:__tests__|tests?|specs?|fixtures?|mocks?|snapshots?)(?:\/|$)|\.(?:test|spec)\.[^/]+$/i
const DOC_PATH = /(^|\/)(?:docs?|documentation)(?:\/|$)|(^|\/)(?:readme|changelog|contributing|license|authors|notice)(?:\.[^/]*)?$/i
const GENERATED_PATH = /(^|\/)(?:dist|build|coverage|generated|vendor|node_modules)(?:\/|$)|(^|\/)(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|composer\.lock|cargo\.lock|poetry\.lock)$/i
const SOURCE_PATH = /\.(?:js|jsx|mjs|cjs|ts|tsx|mts|cts|py|pyw|rb|php|java|kt|kts|scala|go|rs|swift|c|h|cc|cpp|cxx|hpp|hh|hxx|cs|fs|fsx|vb|dart|lua|r|ex|exs|erl|hrl|clj|cljs|cljc|groovy|sh|bash|zsh|fish|ps1|sql|vue|svelte|astro|html|htm|css|scss|sass|less)$/i

/** Source files open by default; tests, docs, generated files and unknown types stay folded. */
function defaultExpandedFiles(files: DiffFile[]): Set<number> {
  const expanded = new Set<number>()
  files.forEach((file, index) => {
    const path = displayPath(file.newPath === '/dev/null' ? file.oldPath : file.newPath)
    if (!file.binary && file.hunks.length > 0
      && !TEST_PATH.test(path) && !DOC_PATH.test(path) && !GENERATED_PATH.test(path)
      && SOURCE_PATH.test(path)) {
      expanded.add(index)
    }
  })
  return expanded
}

export interface DiffViewProps {
  onQuote?: (text: string) => void
  /** Unified diff text (`git.diff` or `git.commit-diff` payloads). */
  diff: string
  /** Untracked-file content: when present, renders as a full-file addition instead of parsing. */
  untrackedPath?: string
  untrackedContent?: string
}

export function DiffView({ onQuote, diff, untrackedPath, untrackedContent }: DiffViewProps) {
  const parsed = useMemo<ParsedDiff>(() => {
    if (untrackedPath !== undefined) {
      return { files: [untrackedFile(untrackedPath, untrackedContent ?? '')] }
    }
    return parseUnifiedDiff(diff)
  }, [diff, untrackedPath, untrackedContent])
  const [expanded, setExpanded] = useState(false)
  const [expandedFiles, setExpandedFiles] = useState<Set<number>>(() => defaultExpandedFiles(parsed.files))

  useEffect(() => { setExpandedFiles(defaultExpandedFiles(parsed.files)) }, [parsed])

  // Flatten into display rows so the cap can slice a single list.
  const rows = useMemo(() => {
    const out: DisplayRow[] = []
    parsed.files.forEach((file, fileIndex) => {
      out.push({ key: `f${fileIndex}`, file, fileIndex, type: 'path' })
      if (file.binary || !expandedFiles.has(fileIndex)) return
      file.hunks.forEach((hunk, hunkIndex) => {
        out.push({ key: `f${fileIndex}h${hunkIndex}`, file, fileIndex, type: 'hunk', hunk })
        alignDiffLines(hunk.lines).forEach((line, lineIndex) => {
          out.push({ key: `f${fileIndex}h${hunkIndex}l${lineIndex}`, file, fileIndex, type: 'line', hunk, line })
        })
      })
    })
    return out
  }, [parsed, expandedFiles])

  const hidden = rows.length - MAX_DIFF_ROWS
  const capped = hidden > 0 && !expanded
  const headLines = Math.ceil(MAX_DIFF_ROWS / 2)
  const tailLines = MAX_DIFF_ROWS - headLines
  const head = capped ? rows.slice(0, headLines) : rows
  const tail = capped ? rows.slice(rows.length - tailLines) : []

  if (rows.length === 0) return null

  const renderRow = (row: DisplayRow, highlights: Highlights): ReactNode => {
    if (row.type === 'path') {
      const tag = fileTag(row.file)
      const from = displayPath(row.file.oldPath)
      const to = displayPath(row.file.newPath)
      const expandable = !row.file.binary && row.file.hunks.length > 0
      const fileExpanded = expandedFiles.has(row.fileIndex)
      return (
        <button
          key={row.key}
          type="button"
          className={css.gitDiffFile}
          disabled={!expandable}
          aria-expanded={expandable ? fileExpanded : undefined}
          onClick={() => {
            setExpandedFiles(current => {
              const next = new Set(current)
              if (next.has(row.fileIndex)) next.delete(row.fileIndex)
              else next.add(row.fileIndex)
              return next
            })
          }}
        >
          {expandable && <span aria-hidden="true" className={clsx(css.gitDiffFileChevron, fileExpanded && css.gitDiffFileChevronExpanded)}>›</span>}
          <span className={css.gitDiffFilePath}>{to}</span>
          {from !== to && <span className={css.gitDiffFileOld}>← {from}</span>}
          {tag !== null && <span className={css.gitDiffFileTag}>{tag}</span>}
        </button>
      )
    }
    if (row.type === 'hunk') {
      const hunk = row.hunk!
      return (
        <div key={row.key} className={css.gitDiffHunk}>
          <span className={css.gitDiffHunkHeader}>@@ -{hunk.oldStart},{hunk.lines.filter(l => l.oldNum !== null).length} +{hunk.newStart},{hunk.lines.filter(l => l.newNum !== null).length} @@</span>
          {hunk.header !== '' && <span className={css.gitDiffHunkSection}>{hunk.header}</span>}
        </div>
      )
    }
    const line = row.line!
    if (line.meta !== undefined) {
      return <div key={row.key} className={css.gitDiffMeta}><span className={css.gitDiffMetaText}>{line.meta}</span></div>
    }
    const renderSide = (side: 'old' | 'new'): ReactNode => {
      const value = line[side]
      const num = side === 'old' ? value?.oldNum : value?.newNum
      const path = (side === 'old' ? row.file.oldPath : row.file.newPath).replace(/^[ab]\//, '')
      const anchor = `${path}:${num} (${side === 'old' ? '-' : '+'})`
      const spans = value === null ? undefined : highlights[side].get(value)
      return (
        <div className={clsx(css.gitDiffSide, value?.kind === 'del' && css.gitDiffDel, value?.kind === 'add' && css.gitDiffAdd)}>
          {value !== null && (
            <>
              {onQuote && num != null
                ? <button type="button" data-review-line className={css.gitDiffNum} title={t('quoteLine')} aria-label={t('quoteLine') + ' ' + anchor}
                    onClick={() => onQuote(anchor + ' ' + value.text)}>{num}</button>
                : <span className={css.gitDiffNum}>{num}</span>}
              <code className={css.gitDiffCode}>
                {spans !== undefined
                  ? spans.map((span, index) => <span key={index} style={span.style}>{span.text}</span>)
                  : value.text}
              </code>
            </>
          )}
        </div>
      )
    }
    return (
      <div key={row.key} className={css.gitDiffLine}>
        {renderSide('old')}
        {renderSide('new')}
      </div>
    )
  }

  const renderVisibleRows = (visible: DisplayRow[], part: string): ReactNode => {
    const byFile = new Map<number, DisplayRow[]>()
    for (const row of visible) {
      if (!byFile.has(row.fileIndex)) byFile.set(row.fileIndex, [])
      byFile.get(row.fileIndex)!.push(row)
    }
    return [...byFile].map(([index, fileRows]) => (
      <DiffFileRows key={`${part}:${index}`} file={fileRows[0]!.file} rows={fileRows} renderRow={renderRow} />
    ))
  }

  return (
    <div className={css.gitDiff}>
      <div className={css.gitDiffBody}>
        {renderVisibleRows(head, 'head')}
        {hidden > 0 && (
          <button type="button" className={css.gitDiffExpand} aria-expanded={expanded} onClick={() => { setExpanded(value => !value) }}>
            {expanded ? t('diffCollapse') : t('diffExpand', { count: hidden })}
          </button>
        )}
        {renderVisibleRows(tail, 'tail')}
      </div>
    </div>
  )
}
