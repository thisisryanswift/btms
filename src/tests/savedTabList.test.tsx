import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SavedTabList } from '../components/manager/SavedTabList';

describe('SavedTabList "Open"', () => {
  const isAllowedIncognitoAccess = vi.fn();
  const onNotify = vi.fn();
  const url = 'https://saved.example.com/';

  beforeEach(() => {
    vi.clearAllMocks();
    (chrome as any).extension = { isAllowedIncognitoAccess };
    vi.mocked(chrome.windows.create as any).mockResolvedValue({ id: 5, incognito: true });
  });

  const open = (incognito: boolean) => {
    const tab = { id: 1, index: 0, url, title: 'Saved', pinned: false, active: true };
    render(
      <SavedTabList
        windows={[{ id: 1, focused: true, incognito, state: 'normal', tabs: [tab] }]}
        onNotify={onNotify}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open tab Saved' }));
    return waitFor(() => expect(onNotify).toHaveBeenCalled());
  };

  it('opens a regular tab in the background', async () => {
    await open(false);
    expect(chrome.tabs.create).toHaveBeenCalledWith({ url, active: false });
    expect(chrome.windows.create).not.toHaveBeenCalled();
  });

  it('opens a private tab in a private window', async () => {
    isAllowedIncognitoAccess.mockResolvedValue(true);
    await open(true);
    expect(chrome.windows.create).toHaveBeenCalledWith({ url, incognito: true });
    expect(chrome.tabs.create).not.toHaveBeenCalled();
  });

  it('opens nothing for a private tab without Incognito access', async () => {
    isAllowedIncognitoAccess.mockResolvedValue(false);
    await open(true);
    expect(onNotify).toHaveBeenCalledWith(expect.stringContaining('allowed in Incognito'), 'error');
    expect(chrome.windows.create).not.toHaveBeenCalled();
    expect(chrome.tabs.create).not.toHaveBeenCalled();
  });
});
