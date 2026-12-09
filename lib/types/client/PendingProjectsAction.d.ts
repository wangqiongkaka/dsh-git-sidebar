export interface WorkspaceSessionCandidate {
    id: string;
    displayTitle?: string;
    origin?: string;
    blank?: boolean;
    updatedAt?: number;
}
export interface PendingProjectItem {
    workspaceId: string;
    title: string;
    path: string;
    branch?: string;
    uncommitted: number;
    unpushed: number;
    sessionId?: string;
    sessionTitle?: string;
    current: boolean;
}
export interface PendingProjectsActionProps {
    items: readonly PendingProjectItem[];
    workspaces: readonly {
        workspaceId: string;
        title?: string;
        path: string;
    }[];
    refreshing: boolean;
    onRefresh: () => void;
    onOpen: (item: PendingProjectItem) => Promise<void> | void;
}
/**
 * Pick the session to enter when clicking a project row:
 * keep the current session if it already belongs to the workspace;
 * otherwise choose the most recently updated non-subagent non-blank session,
 * falling back to the first non-subagent (blank) session.
 */
export declare function pickWorkspaceSession<T extends WorkspaceSessionCandidate>(workspace: {
    sessionIds: readonly string[];
}, byId: Readonly<Record<string, T | undefined>>, currentSessionId?: string): T | undefined;
export declare function PendingProjectsAction({ items, workspaces, refreshing, onRefresh, onOpen }: PendingProjectsActionProps): import("react").JSX.Element | null;
