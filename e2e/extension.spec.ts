import type { Page } from '@playwright/test';
import type { LiveState, Session, SessionTab, SessionWindow, Snapshot } from '../src/types/session';
import type { BTMSSettings, DeepPartial } from '../src/types/settings';
import { expect, test } from './fixtures';

interface Stored {
  sessions?: Session[];
  snapshots?: Snapshot[];
  live_state?: LiveState;
}

const readStorage = (page: Page): Promise<Stored> =>
  page.evaluate(() => chrome.storage.local.get());

const storeSettings = (page: Page, settings: DeepPartial<BTMSSettings>) =>
  page.evaluate((value) => chrome.storage.sync.set({ btms_settings: value }), settings);

const urlsOf = (windows: { tabs?: { url?: string }[] }[] = []) =>
  windows.flatMap((win) => (win.tabs ?? []).map((tab) => tab.url));

/** Opens a window and returns once its pages have loaded, so that they have titles */
const openWindow = async (page: Page, urls: string[], incognito = false): Promise<number> => {
  const id = await page.evaluate(
    async (options) => (await chrome.windows.create(options))!.id!,
    { url: urls, incognito }
  );
  await expect
    .poll(() =>
      page.evaluate(
        async (windowId) => (await chrome.tabs.query({ windowId })).map((tab) => tab.status),
        id
      )
    )
    .toEqual(urls.map(() => 'complete'));
  return id;
};

/** Windows opened since `known`, with their tabs */
const newWindows = async (page: Page, known: number[]) =>
  (await page.evaluate(() => chrome.windows.getAll({ populate: true }))).filter(
    (win) => !known.includes(win.id!)
  );

const windowIds = (page: Page) =>
  page.evaluate(async () => (await chrome.windows.getAll()).map((win) => win.id!));

const makeSession = (name: string, windows: { url: string; incognito: boolean }[]): Session => ({
  id: name,
  name,
  tags: [],
  windows: windows.map(
    ({ url, incognito }, index): SessionWindow => ({
      id: index + 1,
      focused: index === 0,
      incognito,
      state: 'normal',
      tabs: [{ id: index + 1, index: 0, url, title: url, pinned: false, active: true }],
    })
  ),
  tabCount: windows.length,
  windowCount: windows.length,
  createdAt: 1000,
  updatedAt: 1000,
});

const storeSession = (page: Page, session: Session) =>
  page.evaluate((value) => chrome.storage.local.set({ sessions: [value] }), session);

const openTabFromManager = async (page: Page, title: string) => {
  await page.getByRole('button', { name: /^Show Tabs/ }).click();
  await page.getByRole('button', { name: `Open tab ${title}` }).click();
};

const restoreFromManager = (page: Page, name: string) =>
  page
    .getByRole('article')
    .filter({ hasText: name })
    .getByRole('button', { name: 'Restore' })
    .click();

test('the built extension loads', async ({ extension }) => {
  const errors: Error[] = [];
  extension.context.on('weberror', (webError) => errors.push(webError.error()));

  const panel = await extension.open('sidepanel.html');
  await expect(panel.getByRole('button', { name: 'Save', exact: true })).toBeVisible();

  const manager = await extension.open('options.html');
  await expect(manager.getByRole('heading', { name: 'BTMS Manager' })).toBeVisible();
  await manager.getByRole('tab', { name: 'Settings' }).click();
  await expect(manager.getByRole('switch', { name: 'Lazy Restore' })).toBeChecked();

  await expect
    .poll(() => manager.evaluate(() => chrome.alarms.get('snapshot-periodic')))
    .toMatchObject({ periodInMinutes: 15 });
  expect(errors).toEqual([]);
});

test('a Session saved in the Side Panel is restored from the Manager', async ({
  extension,
  site,
}) => {
  const { control } = extension;
  const urls = [`${site}/pinned`, `${site}/grouped`, `${site}/plain`];

  // Opened first: new pages go to the window used last
  const panel = await extension.open('sidepanel.html');
  const windowId = await openWindow(control, urls);
  await control.evaluate(async (id) => {
    const [pinned, grouped] = await chrome.tabs.query({ windowId: id });
    await chrome.tabs.update(pinned.id!, { pinned: true });
    const groupId = await chrome.tabs.group({
      tabIds: grouped.id!,
      createProperties: { windowId: id },
    });
    await chrome.tabGroups.update(groupId, { title: 'Docs', color: 'purple' });
  }, windowId);

  await panel.getByRole('button', { name: 'All Windows' }).click();
  await panel.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(panel.getByRole('article')).toHaveCount(1);
  const [session] = (await readStorage(control)).sessions!;
  expect(urlsOf(session.windows)).toEqual(expect.arrayContaining(urls));

  // Leave only the window of interest, so the restore opens one window
  await control.evaluate(
    async ([saved, id]) => {
      const windows = saved.windows.filter((win) => win.id === id);
      await chrome.storage.local.set({
        sessions: [{ ...saved, name: 'Smoke', windows, windowCount: 1, tabCount: 3 }],
      });
      await chrome.windows.remove(id);
    },
    [session, windowId] as const
  );
  const known = await windowIds(control);

  await restoreFromManager(control, 'Smoke');
  await expect(control.getByText('Restored "Smoke" (3 tabs).')).toBeVisible();

  const [restored, ...others] = await newWindows(control, known);
  expect(others).toEqual([]);
  expect(restored.tabs!.map((tab) => [tab.url, tab.pinned, tab.active, tab.discarded])).toEqual([
    [urls[0], true, true, false],
    // Lazy Restore: unloaded until clicked
    [urls[1], false, false, true],
    [urls[2], false, false, true],
  ]);
  const groups = await control.evaluate(
    (id) => chrome.tabGroups.query({ windowId: id }),
    restored.id!
  );
  expect(groups).toMatchObject([{ title: 'Docs', color: 'purple' }]);
  expect(restored.tabs![1].groupId).toBe(groups[0].id);
});

test('private windows are never restored as regular ones without Incognito access', async ({
  extension,
  site,
}) => {
  const { control } = extension;
  const privateUrl = `${site}/private`;
  await storeSession(
    control,
    makeSession('Mixed', [
      { url: privateUrl, incognito: true },
      { url: `${site}/regular`, incognito: false },
    ])
  );
  const known = await windowIds(control);

  await restoreFromManager(control, 'Mixed');
  await expect(control.getByRole('alert')).toContainText(
    'Failed to restore 1 of 2 windows: Private windows can only be restored when BTMS is allowed'
  );

  const opened = await newWindows(control, known);
  expect(urlsOf(opened)).toEqual([`${site}/regular`]);
  expect(opened[0].incognito).toBe(false);

  // Nor does "Open" on the single tab
  await openTabFromManager(control, privateUrl);
  await expect(control.getByText(/^Failed to open tab: Private/)).toBeVisible();
  expect(urlsOf(await newWindows(control, []))).not.toContain(privateUrl);
});

test('with Incognito access, private tabs are saved only when asked and stay private', async ({
  extension,
  site,
}) => {
  await extension.allowInIncognito();
  const { control } = extension;
  const privateUrl = `${site}/private`;
  const panel = await extension.open('sidepanel.html');
  const privateWindowId = await openWindow(control, [privateUrl], true);

  await panel.getByRole('button', { name: 'All Windows' }).click();
  const save = async (count: number) => {
    await panel.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(panel.getByRole('article')).toHaveCount(count);
    return (await readStorage(control)).sessions![0];
  };

  // "Include Incognito Windows" is off by default
  expect(urlsOf((await save(1)).windows)).not.toContain(privateUrl);

  await storeSettings(control, { privacy: { saveIncognito: true } });
  const session = await save(2);
  const privateWindows = session.windows.filter((win) => urlsOf([win]).includes(privateUrl));
  expect(privateWindows).toMatchObject([{ incognito: true }]);

  await control.evaluate((id) => chrome.windows.remove(id), privateWindowId);
  await storeSession(control, makeSession('Private', [{ url: privateUrl, incognito: true }]));
  const known = await windowIds(control);
  await restoreFromManager(control, 'Private');
  await expect(control.getByText('Restored "Private" (1 tabs).')).toBeVisible();

  const opened = await newWindows(control, known);
  expect(opened).toMatchObject([{ incognito: true }]);
  expect(urlsOf(opened)).toEqual([privateUrl]);

  const beforeOpen = await windowIds(control);
  await openTabFromManager(control, privateUrl);
  await expect(control.getByText(`Opened "${privateUrl}" in a private window.`)).toBeVisible();
  const openedTab = await newWindows(control, beforeOpen);
  expect(openedTab).toMatchObject([{ incognito: true }]);
  expect(urlsOf(openedTab)).toEqual([privateUrl]);
});

test('a stopped service worker wakes up to track tabs and recover a closed window', async ({
  extension,
  site,
}) => {
  const { control } = extension;
  const getAlarm = () => control.evaluate(() => chrome.alarms.get('snapshot-periodic'));
  await expect.poll(getAlarm).toBeTruthy();
  const alarm = await getAlarm();

  await extension.stopWorker();
  const windowId = await openWindow(control, [`${site}/a`, `${site}/b`]);
  await expect
    .poll(async () => urlsOf((await readStorage(control)).live_state?.windows))
    .toEqual(expect.arrayContaining([`${site}/a`, `${site}/b`]));

  // Waking up is not a browser start: no recovery Snapshot, and the alarm keeps its time
  expect((await readStorage(control)).snapshots ?? []).toEqual([]);
  expect(await getAlarm()).toEqual(alarm);

  // The closed window can now only be known from storage
  await extension.stopWorker();
  await control.evaluate((id) => chrome.windows.remove(id), windowId);
  await expect
    .poll(async () => (await readStorage(control)).snapshots)
    .toMatchObject([{ trigger: 'window_close', windowCount: 1, tabCount: 2 }]);

  const { snapshots, live_state } = await readStorage(control);
  expect(urlsOf(snapshots![0].windows)).toEqual([`${site}/a`, `${site}/b`]);
  expect(live_state!.windows.map((win) => win.id)).not.toContain(windowId);
});

test('Session tabs removed at the same time from two pages are both removed', async ({
  extension,
  site,
}) => {
  const [first, second] = [extension.control, await extension.open('options.html')];
  const session = makeSession('Busy', [{ url: `${site}/0`, incognito: false }]);
  session.windows[0].tabs = [0, 1, 2].map(
    (index): SessionTab => ({
      id: index + 1,
      index,
      url: `${site}/${index}`,
      title: `Tab ${index}`,
      pinned: false,
      active: index === 0,
    })
  );
  await storeSession(first, session);

  for (const page of [first, second]) {
    await page.getByRole('button', { name: /^Show Tabs/ }).click();
  }
  await Promise.all([
    first.getByRole('button', { name: 'Remove tab Tab 0' }).click(),
    second.getByRole('button', { name: 'Remove tab Tab 1' }).click(),
  ]);

  await expect
    .poll(async () => urlsOf((await readStorage(first)).sessions![0].windows))
    .toEqual([`${site}/2`]);
});
