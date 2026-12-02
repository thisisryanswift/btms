// BTMS Background Service Worker - MV3 Live State & Snapshot recovery (ADR-0001)
// Note: defineBackground is auto-imported by WXT.
// ALL Chrome event listeners MUST be registered synchronously at top level before any await.

import { SettingsService } from '../src/services/SettingsService';
import {
  captureAndSaveLiveState,
  createLiveStateDebouncer,
} from '../src/services/recovery/liveState';
import {
  SNAPSHOT_ALARM_NAME,
  capturePeriodicSnapshot,
  handleBrowserStartup,
  handleWindowRemoved,
  syncSnapshotAlarm,
} from '../src/services/recovery/snapshots';

export default defineBackground(() => {
  const liveStateDebouncer = createLiveStateDebouncer(() => captureAndSaveLiveState());

  // 1. Open Side Panel when clicking extension action icon
  chrome.action.onClicked.addListener(async (tab) => {
    try {
      if (tab.id !== undefined) {
        await chrome.sidePanel.open({ tabId: tab.id });
      } else if (tab.windowId !== undefined) {
        await chrome.sidePanel.open({ windowId: tab.windowId });
      }
    } catch (error) {
      console.error('❌ Failed to open Side Panel:', error);
    }
  });

  // 2. Periodic Snapshot alarm
  chrome.alarms.onAlarm.addListener(async (alarm) => {
    if (alarm.name !== SNAPSHOT_ALARM_NAME) {
      return;
    }
    try {
      await capturePeriodicSnapshot();
    } catch (error) {
      console.error('❌ Periodic snapshot capture failed:', error);
    }
  });

  // 3. Browser startup recovery (fires only on browser launch, never on SW wake-ups)
  chrome.runtime.onStartup.addListener(async () => {
    liveStateDebouncer.cancel();
    try {
      await handleBrowserStartup();
    } catch (error) {
      console.error('❌ Browser startup recovery failed:', error);
    }
  });

  // 4. Extension install / update initialization
  chrome.runtime.onInstalled.addListener(async () => {
    try {
      const settings = await SettingsService.getInstance().getSettings();
      await syncSnapshotAlarm(settings);
      await captureAndSaveLiveState(settings);
    } catch (error) {
      console.error('❌ Extension install initialization failed:', error);
    }
  });

  // 5. Window close recovery from Live State
  chrome.windows.onRemoved.addListener(async (windowId) => {
    // Cancel any pending debounced Live State write so the closed window's
    // tabs remain intact in live_state when we promote them.
    liveStateDebouncer.cancel();
    try {
      await handleWindowRemoved(windowId);
    } catch (error) {
      console.error('❌ Window close snapshot recovery failed:', error);
    }
  });

  // 6-8. Debounced Live State tracking on tab mutations
  chrome.tabs.onCreated.addListener(() => {
    liveStateDebouncer.schedule();
  });

  chrome.tabs.onUpdated.addListener((_tabId, changeInfo) => {
    if (
      changeInfo.url !== undefined ||
      changeInfo.title !== undefined ||
      changeInfo.pinned !== undefined ||
      changeInfo.status === 'complete' ||
      changeInfo.groupId !== undefined
    ) {
      liveStateDebouncer.schedule();
    }
  });

  chrome.tabs.onRemoved.addListener((_tabId, removeInfo) => {
    if (removeInfo?.isWindowClosing) {
      return;
    }
    liveStateDebouncer.schedule();
  });

  // 9. Keep periodic snapshot alarm in sync with chrome.storage.sync settings changes
  SettingsService.getInstance().onSettingsChanged((newSettings) => {
    void syncSnapshotAlarm(newSettings).catch((error) => {
      console.error('❌ Failed to sync snapshot alarm after settings update:', error);
    });
  });
});
