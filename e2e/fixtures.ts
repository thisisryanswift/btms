import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, expect, test as base, type BrowserContext, type Page } from '@playwright/test';

const EXTENSION_DIR = resolve(import.meta.dirname, '../.output/chrome-mv3');

/** The built extension, running in a browser with a fresh profile */
export interface Extension {
  context: BrowserContext;
  id: string;
  /**
   * Manager page, also used for Chrome API calls. Unlike calls made in the
   * service worker, these do not keep the worker alive.
   */
  control: Page;
  open: (path: string) => Promise<Page>;
  stopWorker: () => Promise<void>;
  isWorkerRunning: () => Promise<boolean>;
  /** Reloads the extension, so `control` is a new page afterwards */
  allowInIncognito: () => Promise<void>;
}

export const test = base.extend<{ site: string; extension: Extension }>({
  /** Local website: every path is a page titled after it */
  site: async ({}, use) => {
    const server = createServer((request, response) => {
      response.setHeader('content-type', 'text/html');
      response.end(`<title>Page ${request.url}</title>`);
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    await use(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  },

  extension: async ({}, use) => {
    if (!existsSync(resolve(EXTENSION_DIR, 'manifest.json'))) {
      throw new Error('No extension build found. Run "npm run build" first.');
    }

    const context = await chromium.launchPersistentContext('', {
      // The full browser: Playwright's default headless shell cannot load extensions
      channel: 'chromium',
      // Tests act on several tabs at once, and a visible browser only renders one
      headless: true,
      // Chromium crashes when a tab with an emulated viewport is discarded (Lazy Restore)
      viewport: null,
      args: [`--disable-extensions-except=${EXTENSION_DIR}`, `--load-extension=${EXTENSION_DIR}`],
    });

    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    const id = new URL(worker.url()).host;

    const open = async (path: string) => {
      const page = await context.newPage();
      await page.goto(`chrome-extension://${id}/${path}`);
      return page;
    };

    // Outlives extension reloads, unlike the extension's own pages
    const cdp = await context.newCDPSession(context.pages()[0]);
    const findWorker = async () => {
      const { targetInfos } = await cdp.send('Target.getTargets');
      return targetInfos.find((t) => t.type === 'service_worker' && t.url.includes(id));
    };

    const extension: Extension = {
      context,
      id,
      control: await open('options.html'),
      open,
      isWorkerRunning: async () => Boolean(await findWorker()),
      stopWorker: async () => {
        const target = await findWorker();
        if (target) {
          await cdp.send('Target.closeTarget', { targetId: target.targetId });
        }
        await expect.poll(findWorker, 'service worker stops').toBeUndefined();
      },
      allowInIncognito: async () => {
        const page = await context.newPage();
        await page.goto('chrome://extensions');
        // What the switches on this page call. Unpacked extensions stay disabled
        // after a reload unless developer mode is on.
        await page.evaluate(async (extensionId) => {
          const { developerPrivate } = chrome as any;
          await developerPrivate.updateProfileConfiguration({ inDeveloperMode: true });
          await developerPrivate.updateExtensionConfiguration({
            extensionId,
            incognitoAccess: true,
          });
        }, id);
        await page.close();
        // Its pages cannot be opened until the reload is done
        await expect(async () => {
          extension.control = await open('options.html');
        }).toPass({ timeout: 10_000 });
        expect(
          await extension.control.evaluate(() => chrome.extension.isAllowedIncognitoAccess())
        ).toBe(true);
      },
    };
    await use(extension);

    await context.close();
  },
});

export { expect };
