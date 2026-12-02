# Live State Cache for MV3 Crash and Window-Close Recovery

In Chrome Manifest V3, querying open tabs inside `chrome.windows.onRemoved` returns nothing for the already-closed window, and service workers can be terminated before browser exit handlers finish. We continuously maintain a debounced `Live State` in storage on tab/window mutations, then promote the closed window on `windows.onRemoved` or promote the previous run's `Live State` on the next `chrome.runtime.onStartup` (matching Tab Session Manager's recovery pattern), supplemented by deduped periodic `chrome.alarms` Snapshots with a rolling cap.

## Considered Options
- **Query tabs in `windows.onRemoved`**: Fails in MV3 when the last window closes (`tabCount === 0`) and misses crashes.
- **Periodic alarms only**: Loses up to an entire interval of work on unexpected browser exit or accidental window close.
