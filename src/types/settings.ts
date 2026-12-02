/**
 * Settings interface for BTMS preferences
 * Uses nested structure for organized, wired-only settings
 */
export interface BTMSSettings {
  appearance: {
    theme: 'light' | 'dark' | 'system';
  };

  capture: {
    defaultScope: 'current' | 'all';
  };

  restore: {
    lazyLoad: boolean;
    restoreTabGroups: boolean;
  };

  ai: {
    provider: 'chrome' | 'local' | 'fallback';
    autoEnrich: boolean;
    localEndpoint: {
      baseUrl: string;
      model: string;
      apiKey: string;
    };
  };

  snapshots: {
    enabled: boolean;
    intervalMinutes: number;
    maxSnapshots: number;
  };

  privacy: {
    excludeUrls: string[];
    saveIncognito: boolean;
  };
}

export type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends Array<infer U>
    ? Array<U>
    : T[K] extends object
      ? DeepPartial<T[K]>
      : T[K];
};

/**
 * Default settings for BTMS
 */
export const DEFAULT_SETTINGS: BTMSSettings = {
  appearance: {
    theme: 'system',
  },
  capture: {
    defaultScope: 'current',
  },
  restore: {
    lazyLoad: true,
    restoreTabGroups: true,
  },
  ai: {
    provider: 'chrome',
    autoEnrich: true,
    localEndpoint: {
      baseUrl: 'http://localhost:11434/v1',
      model: '',
      apiKey: '',
    },
  },
  snapshots: {
    enabled: true,
    intervalMinutes: 15,
    maxSnapshots: 20,
  },
  privacy: {
    excludeUrls: [],
    saveIncognito: false,
  },
};
