import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionList } from '../components/SessionList';
import { SessionsTab } from '../components/manager/SessionsTab';
import { QUERY_KEYS } from '../lib/constants';
import type { Session } from '../types/session';

const session = (id: string, tags: string[] = []): Session => ({
  id, name: id, tags, windows: [], tabCount: 0, windowCount: 0, createdAt: 1, updatedAt: 1,
});

describe('tag filter whose tag no longer exists', () => {
  let client: QueryClient;
  const before = [session('tagged', ['work']), session('plain')];
  const after = [session('plain')];

  beforeEach(() => {
    vi.clearAllMocks();
    client = new QueryClient();
  });

  it('stops filtering the Side Panel list', () => {
    const list = (sessions: Session[]) => (
      <QueryClientProvider client={client}><SessionList sessions={sessions} /></QueryClientProvider>
    );
    const { rerender } = render(list(before));
    fireEvent.click(screen.getByRole('button', { name: 'work' }));
    expect(screen.queryByText('plain')).not.toBeInTheDocument();

    rerender(list(after));
    expect(screen.getByText('plain')).toBeInTheDocument();
  });

  it('stops filtering the Manager list', async () => {
    client.setQueryData(QUERY_KEYS.sessions, before);
    render(<QueryClientProvider client={client}><SessionsTab onNotify={() => {}} /></QueryClientProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'work' }));
    expect(screen.queryByText('plain')).not.toBeInTheDocument();

    act(() => { client.setQueryData(QUERY_KEYS.sessions, after); });
    await waitFor(() => expect(screen.getByText('plain')).toBeInTheDocument());
  });
});
