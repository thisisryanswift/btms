import '@testing-library/jest-dom';
import { vi } from 'vitest';

const chromeMock = {
  storage: {
    local: {
      get: vi.fn(),
      set: vi.fn(),
      remove: vi.fn(),
      clear: vi.fn(),
    },
    sync: {
      get: vi.fn(),
      set: vi.fn(),
      remove: vi.fn(),
      clear: vi.fn(),
    },
    onChanged: {
      addListener: vi.fn(),
      removeListener: vi.fn(),
    },
  },
  runtime: {
    getURL: vi.fn(),
    sendMessage: vi.fn(),
    onMessage: {
      addListener: vi.fn(),
      removeListener: vi.fn(),
    },
  },
  tabs: {
    query: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
  },
  windows: {
    getAll: vi.fn(),
    getCurrent: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    onRemoved: {
      addListener: vi.fn(),
    },
  },
  alarms: {
    create: vi.fn(),
    get: vi.fn(),
    getAll: vi.fn(),
    clear: vi.fn(),
    onAlarm: {
      addListener: vi.fn(),
    },
  },
};

const languageModelMock = {
  availability: vi.fn(),
  create: vi.fn(),
};

Object.defineProperty(globalThis, 'chrome', {
  value: chromeMock,
  writable: true,
  configurable: true,
});

Object.defineProperty(globalThis, 'LanguageModel', {
  value: languageModelMock,
  writable: true,
  configurable: true,
});

// jsdom has no Web Locks. Exclusive-only fake: callbacks for one name run in order.
const lockTails = new Map<string, Promise<unknown>>();

Object.defineProperty(navigator, 'locks', {
  value: {
    request: <T>(name: string, callback: () => Promise<T>): Promise<T> => {
      const run = (lockTails.get(name) ?? Promise.resolve()).then(callback);
      lockTails.set(name, run.catch(() => {}));
      return run;
    },
  },
  configurable: true,
});
