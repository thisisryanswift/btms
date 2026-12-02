import React, { useState, useMemo, useCallback, memo, useEffect } from 'react';
import type { Session } from '../types/session';
import { formatSmartDate } from '../lib/datetime';
import { Dropdown, type DropdownItem } from './Dropdown';
import { TabFavicon } from './sidepanel/TabFavicon';

export interface SessionItemProps {
    session: Session;
    isExpanded: boolean;
    isEnriching?: boolean;
    onToggle: (sessionId: string) => void;
    onRestore: (sessionId: string) => void;
    onRestoreInCurrentWindow: (sessionId: string) => void;
    onUpdateWithCurrentWindow: (sessionId: string) => void;
    onAddCurrentTab: (sessionId: string) => void;
    onRerunAI: (session: Session) => void;
    onDelete: (sessionId: string) => void;
    onExport: (session: Session) => void;
    onEdit: (session: Session) => void;
}

const TAB_GROUP_COLOR_CLASSES: Record<string, string> = {
    grey: 'bg-gray-400',
    blue: 'bg-blue-500',
    red: 'bg-red-500',
    yellow: 'bg-yellow-400',
    green: 'bg-green-500',
    pink: 'bg-pink-500',
    purple: 'bg-purple-500',
    cyan: 'bg-cyan-500',
    orange: 'bg-orange-500',
};

function formatCount(count: number, singular: string): string {
    return `${count} ${count === 1 ? singular : `${singular}s`}`;
}

export const SessionItem = memo(({
    session,
    isExpanded,
    isEnriching = false,
    onToggle,
    onRestore,
    onRestoreInCurrentWindow,
    onUpdateWithCurrentWindow,
    onAddCurrentTab,
    onRerunAI,
    onDelete,
    onExport,
    onEdit,
}: SessionItemProps) => {
    const [expandedWindows, setExpandedWindows] = useState<Set<number>>(new Set());

    useEffect(() => {
        if (!isExpanded) {
            setExpandedWindows(new Set());
        }
    }, [isExpanded]);

    const handleRestoreSession = useCallback((e: React.MouseEvent) => {
        e.stopPropagation();
        onRestore(session.id);
    }, [session.id, onRestore]);

    const toggleExpanded = useCallback(() => {
        onToggle(session.id);
    }, [session.id, onToggle]);

    const dropdownItems: DropdownItem[] = useMemo(() => [
        {
            label: 'Open in current window',
            onClick: () => onRestoreInCurrentWindow(session.id),
            icon: (
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                </svg>
            ),
        },
        {
            label: 'Update with current window',
            onClick: () => onUpdateWithCurrentWindow(session.id),
            icon: (
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                </svg>
            ),
        },
        {
            label: 'Add current tab',
            onClick: () => onAddCurrentTab(session.id),
            icon: (
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                </svg>
            ),
        },
        {
            label: isEnriching ? 'Enriching...' : 'Re-run AI',
            onClick: () => onRerunAI(session),
            disabled: isEnriching,
            icon: (
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 3v4M3 5h4M6 17v4m-2-2h4m5-16l2.286 6.857L21 12l-5.714 2.143L13 21l-2.286-6.857L5 12l5.714-2.143L13 3z" />
                </svg>
            ),
        },
        {
            label: 'Edit',
            onClick: () => onEdit(session),
            icon: (
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                </svg>
            ),
        },
        {
            label: 'Export JSON',
            onClick: () => onExport(session),
            icon: (
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a2 2 0 002 2h12a2 2 0 002-2v-1M16 8l-4-4m0 0L8 8m4-4v12" />
                </svg>
            ),
            variant: 'success',
        },
        {
            label: 'Delete',
            onClick: () => onDelete(session.id),
            icon: (
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                </svg>
            ),
            variant: 'danger',
        },
    ], [
        session,
        isEnriching,
        onRestoreInCurrentWindow,
        onUpdateWithCurrentWindow,
        onAddCurrentTab,
        onRerunAI,
        onEdit,
        onExport,
        onDelete,
    ]);

    const formattedDate = useMemo(() => {
        return formatSmartDate(session.updatedAt || session.createdAt);
    }, [session.updatedAt, session.createdAt]);

    const expandedContent = useMemo(() => {
        if (!isExpanded) return null;

        const MAX_VISIBLE_TABS = 6;

        return (
            <div className="mt-3 pt-3 border-t border-gray-200 dark:border-gray-700 space-y-3">
                {session.windows.map((window, windowIndex) => {
                    const isWindowExpanded = expandedWindows.has(windowIndex);
                    const visibleTabs = isWindowExpanded
                        ? window.tabs
                        : window.tabs.slice(0, MAX_VISIBLE_TABS);
                    const hiddenCount = window.tabs.length - MAX_VISIBLE_TABS;

                    return (
                        <div key={`${window.id}-${windowIndex}`} className="text-xs">
                            {session.windows.length > 1 && (
                                <div className="font-medium text-gray-600 dark:text-gray-400 mb-1.5">
                                    Window {windowIndex + 1} · {formatCount(window.tabs.length, 'tab')}
                                </div>
                            )}
                            <ul className="space-y-1.5">
                                {visibleTabs.map((tab, tabIndex) => {
                                    const hasGroup = typeof tab.groupId === 'number' && tab.groupId >= 0;
                                    const groupColorClass =
                                        (tab.groupColor && TAB_GROUP_COLOR_CLASSES[tab.groupColor]) || 'bg-gray-400';

                                    return (
                                        <li
                                            key={`${window.id}-${tab.id}-${tabIndex}`}
                                            className="flex items-center gap-2 text-gray-600 dark:text-gray-300 min-w-0"
                                            title={tab.url}
                                        >
                                            <TabFavicon favicon={tab.favicon} />
                                            {hasGroup && (
                                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium rounded bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 flex-shrink-0 max-w-[96px]">
                                                    <span className={`w-2 h-2 rounded-full flex-shrink-0 ${groupColorClass}`} />
                                                    <span className="truncate">{tab.groupTitle || 'Group'}</span>
                                                </span>
                                            )}
                                            <span className="truncate flex-1">{tab.title}</span>
                                            {tab.pinned && (
                                                <span
                                                    className="text-[10px] text-gray-400 dark:text-gray-500 flex-shrink-0"
                                                    title="Pinned tab"
                                                >
                                                    Pinned
                                                </span>
                                            )}
                                        </li>
                                    );
                                })}
                            </ul>

                            {hiddenCount > 0 && (
                                <div className="pt-1.5 pl-5">
                                    {!isWindowExpanded ? (
                                        <button
                                            type="button"
                                            onClick={() => setExpandedWindows(prev => new Set([...prev, windowIndex]))}
                                            className="text-blue-600 dark:text-blue-400 hover:underline font-medium"
                                        >
                                            Show {formatCount(hiddenCount, 'more tab')}
                                        </button>
                                    ) : (
                                        <button
                                            type="button"
                                            onClick={() => setExpandedWindows(prev => {
                                                const next = new Set(prev);
                                                next.delete(windowIndex);
                                                return next;
                                            })}
                                            className="text-gray-500 dark:text-gray-400 hover:underline"
                                        >
                                            Show less
                                        </button>
                                    )}
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>
        );
    }, [isExpanded, session.windows, expandedWindows]);

    return (
        <article className="p-3 bg-white dark:bg-gray-900 hover:bg-gray-50/70 dark:hover:bg-gray-800/60 transition-colors">
            <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-1.5 flex-1 min-w-0">
                    <button
                        type="button"
                        onClick={toggleExpanded}
                        aria-expanded={isExpanded}
                        aria-label={isExpanded ? `Collapse ${session.name}` : `Expand ${session.name}`}
                        className="mt-0.5 p-0.5 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 rounded transition-colors flex-shrink-0"
                    >
                        <svg
                            className={`w-4 h-4 transition-transform ${isExpanded ? 'rotate-90' : ''}`}
                            fill="none"
                            stroke="currentColor"
                            viewBox="0 0 24 24"
                            aria-hidden="true"
                        >
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                        </svg>
                    </button>

                    <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                            <h3 className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">
                                {session.name}
                            </h3>
                            {isEnriching && (
                                <span
                                    role="status"
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium rounded-full bg-purple-50 text-purple-700 dark:bg-purple-900/30 dark:text-purple-300 flex-shrink-0 animate-pulse"
                                >
                                    Enriching...
                                </span>
                            )}
                        </div>

                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-gray-500 dark:text-gray-400">
                            <span>{formattedDate}</span>
                            <span aria-hidden="true">·</span>
                            <span>{formatCount(session.tabCount, 'tab')}</span>
                            <span aria-hidden="true">·</span>
                            <span>{formatCount(session.windowCount, 'window')}</span>
                        </div>

                        {session.tags.length > 0 && (
                            <div className="mt-1.5 flex flex-wrap gap-1">
                                {session.tags.slice(0, 3).map((tag) => (
                                    <span
                                        key={tag}
                                        className="inline-block px-1.5 py-0.5 text-[11px] rounded bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300"
                                    >
                                        {tag}
                                    </span>
                                ))}
                                {session.tags.length > 3 && (
                                    <span className="text-[11px] text-gray-500 dark:text-gray-400 self-center">
                                        +{session.tags.length - 3}
                                    </span>
                                )}
                            </div>
                        )}

                        {session.summary && (
                            <p className="mt-1.5 text-xs text-gray-600 dark:text-gray-400 line-clamp-2">
                                {session.summary}
                            </p>
                        )}
                    </div>
                </div>

                <div className="flex items-center gap-1 flex-shrink-0">
                    <button
                        type="button"
                        onClick={handleRestoreSession}
                        className="px-2.5 py-1 text-xs bg-blue-600 text-white rounded-md hover:bg-blue-700 transition-colors font-medium"
                    >
                        Restore
                    </button>

                    <Dropdown
                        trigger={
                            <button
                                type="button"
                                className="p-1 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-md transition-colors"
                                aria-label={`More actions for ${session.name}`}
                            >
                                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 5v.01M12 12v.01M12 19v.01M12 6a1 1 0 110-2 1 1 0 010 2zm0 7a1 1 0 110-2 1 1 0 010 2zm0 7a1 1 0 110-2 1 1 0 010 2z" />
                                </svg>
                            </button>
                        }
                        items={dropdownItems}
                    />
                </div>
            </div>

            {expandedContent}
        </article>
    );
});

SessionItem.displayName = 'SessionItem';
