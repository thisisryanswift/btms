// BTMS Background Service Worker - Automatic Snapshot recovery
// Note: defineBackground is auto-imported by WXT

import { SettingsService } from '../src/services/SettingsService';
import { addSnapshot } from '../src/lib/storage';
import { captureAllWindows } from '../src/services/sessions/capture';
import { generateSnapshotId } from '../src/lib/uuid';
import { DEFAULT_SETTINGS, type BTMSSettings } from '../src/types/settings';
import type { Snapshot, SnapshotTrigger } from '../src/types/session';

const SNAPSHOT_ALARM_NAME = 'snapshot-periodic';

export default defineBackground(() => {
  console.log('🚀 BTMS Background Service Worker initializing...');

  class BTMSBackground {
    settings: BTMSSettings = structuredClone(DEFAULT_SETTINGS);

    async initialize() {
      try {
        await this.loadSettings();
        this.setupEventListeners();
        await this.setupSnapshotAlarm();

        if (this.settings.snapshots.enabled) {
          console.log('🚀 Browser started, capturing startup snapshot...');
          await this.captureSnapshot('startup');
        }

        console.log('✅ BTMS Background Service Worker initialized');
      } catch (error) {
        console.error('❌ Failed to initialize background service:', error);
      }
    }

    async loadSettings() {
      this.settings = await SettingsService.getInstance().getSettings();
      console.log('📋 Settings loaded:', this.settings);
    }

    setupEventListeners() {
      // Listen for settings changes in chrome.storage.sync
      SettingsService.getInstance().onSettingsChanged((newSettings) => {
        this.settings = newSettings;
        console.log('🔄 Settings updated, updating snapshot alarm...');
        void this.setupSnapshotAlarm();
      });

      // Listen for window close events
      chrome.windows.onRemoved.addListener(async (windowId) => {
        await this.handleWindowClose(windowId);
      });

      // Listen for extension installation/update
      chrome.runtime.onInstalled.addListener(async (details) => {
        console.log(`📦 Extension ${details.reason}`);
        if (details.reason === 'install') {
          await this.handleInstall();
        }
      });

      // Open Side Panel when clicking extension icon
      chrome.action.onClicked.addListener(async (tab) => {
        if (tab.id) {
          await chrome.sidePanel.open({ tabId: tab.id });
        }
      });
    }

    async setupSnapshotAlarm() {
      await chrome.alarms.clear(SNAPSHOT_ALARM_NAME);

      if (!this.settings.snapshots.enabled) {
        console.log('⏸️ Snapshots disabled');
        return;
      }

      const intervalMinutes = this.settings.snapshots.intervalMinutes;
      await chrome.alarms.create(SNAPSHOT_ALARM_NAME, {
        delayInMinutes: intervalMinutes,
        periodInMinutes: intervalMinutes,
      });

      console.log(`⏰ Snapshot alarm set for every ${intervalMinutes} minutes`);
    }

    async handleWindowClose(windowId: number) {
      if (!this.settings.snapshots.enabled) return;

      console.log(`🪟 Window ${windowId} closed, checking for snapshot...`);

      const windows = await chrome.windows.getAll({ windowTypes: ['normal'] });
      if (windows.length === 0) {
        await this.captureSnapshot('window_close');
      }
    }

    async captureSnapshot(trigger: SnapshotTrigger): Promise<Snapshot | null> {
      if (!this.settings.snapshots.enabled) {
        console.log('⏸️ Snapshots disabled, skipping');
        return null;
      }

      console.log(`💾 Capturing snapshot (trigger: ${trigger})...`);

      try {
        const captured = await captureAllWindows({
          excludeIncognito: !this.settings.privacy.saveIncognito,
          excludeUrls: this.settings.privacy.excludeUrls,
          includeGroups: true,
        });

        if (captured.tabCount === 0) {
          console.log('⏸️ No tabs to save, skipping snapshot');
          return null;
        }

        const isOnlyNewTab =
          captured.windowCount === 1 &&
          captured.tabCount === 1 &&
          (captured.windows[0].tabs[0].url === 'chrome://newtab/' ||
            captured.windows[0].tabs[0].url === 'about:newtab');

        if (isOnlyNewTab) {
          console.log('⏸️ Only new tab open, skipping snapshot');
          return null;
        }

        const snapshot: Snapshot = {
          id: generateSnapshotId(),
          trigger,
          createdAt: Date.now(),
          windows: captured.windows,
          tabCount: captured.tabCount,
          windowCount: captured.windowCount,
        };

        await addSnapshot(snapshot, this.settings.snapshots.maxSnapshots);

        console.log(`✅ Snapshot captured: ${snapshot.id} (${trigger})`);
        return snapshot;
      } catch (error) {
        console.error('❌ Snapshot capture failed:', error);
        return null;
      }
    }

    async handleInstall() {
      console.log('🎉 BTMS installed for the first time');
    }
  }

  const btmsBackground = new BTMSBackground();
  void btmsBackground.initialize();

  chrome.alarms.onAlarm.addListener(async (alarm) => {
    if (alarm.name === SNAPSHOT_ALARM_NAME) {
      console.log('⏰ Periodic snapshot alarm triggered');
      await btmsBackground.captureSnapshot('periodic');
    }
  });

  (globalThis as any).btmsBackground = btmsBackground;

  console.log('✅ BTMS background script fully loaded');
});
