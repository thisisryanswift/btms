# Use chrome.storage.local with Sync-Ready Data Split

We store all session data in `chrome.storage.local` (removing the unused IndexedDB layer) under three separate keys: `sessions` (intentional, future-syncable records with stable UUIDs and `updatedAt` timestamps), `snapshots` (machine-local rolling recovery captures), and `live_state` (machine-local debounced state). Settings remain in `chrome.storage.sync`.

## Considered Options
- **IndexedDB**: Higher raw capacity, but lacks Chrome's built-in `chrome.storage.onChanged` cross-context events needed to keep Background, Side Panel, and Manager in sync without custom messaging.
- **`chrome.storage.sync` for sessions**: 100KB total / 8KB per-item quota is too small for tab histories; future multi-machine sync will use a dedicated sync adapter operating on the `sessions` key.
