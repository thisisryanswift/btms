# BTMS (Better Tab Management System)

A Chrome extension for intentionally saving and resuming browser contexts, backed by an automatic recovery safety net.

## Language

**Session**:
An intentional, named collection of browser tabs, windows, and tab groups saved by the user to preserve and later resume a context.
_Avoid_: Workspace, Saved Session, Backup

**Snapshot**:
An automatic, system-captured recovery record of open browser state, kept separate from Sessions with rolling retention and promotable to a Session.
_Avoid_: Auto-Save, Auto-saved Session

**Save & Close**:
Capturing a Session from the current window (or all windows) and immediately closing those tabs/windows to clear the browser.

**Lazy Restore**:
Reopening a Session's tabs in a discarded, unloaded state (except the active tab) so they do not consume memory until clicked.
_Avoid_: Lazy Tab Loading, Suspended Restore

**Live State**:
A continuously updated, debounced record of currently open windows and tabs maintained in the background so closed windows or browser crashes can be promoted to Snapshots.
_Avoid_: Temp Session, Cache

**AI Enrichment**:
The non-blocking post-save step that generates a Session's name, summary, and tags via the configured AI provider, falling back to deterministic rules when unavailable.

**Side Panel**:
The primary, compact daily hub for saving, searching, and restoring Sessions without leaving the active tab.

**Manager**:
The full-tab workspace for browsing Sessions and Snapshots, editing individual tabs, importing/exporting data, and configuring settings.
_Avoid_: Options Page, Dashboard, Settings Page
