/** Host service faces consumed by the standalone Git plugin. */
import type { Context as CordisContext } from '@deepseek-ai/cordis'
import type { HostConnectionHandle } from '@deepseek-ai/dsh-client-connection'
type HostSession = { header: { cwd?: string } }
type HostAgent = { session: HostSession; ctx: { get(name: 'workingDirectory'): WorkingDirectory | undefined } }
interface WorkingDirectory {
  get(session: HostSession): string
}
export type Context = CordisContext & {
  sessions: { get(id: string): HostSession | undefined }
  agents: { get(id: string): HostAgent | undefined }
  workingDirectory?: WorkingDirectory
  harness?: {
    registerWorktreeSetup?(setup: (path: string, signal?: AbortSignal) => Promise<void>): () => void
    worktreeReview?(sessionId: string): { name: string; token: string; diff: string; truncated: boolean } | null
    sendWorktreeReview?(sessionId: string, token: string, text: string): Promise<void>
  }
  connection: HostConnectionHandle
}
