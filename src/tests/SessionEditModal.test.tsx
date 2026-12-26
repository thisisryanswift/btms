import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Modal } from '../components/Modal';
import { Dropdown } from '../components/Dropdown';
import { SessionEditModal } from '../components/SessionEditModal';
import { AIService } from '../services/ai/AIService';
import type { Session } from '../types/session';

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

  return function Wrapper({ children }: { children: React.ReactNode }) {
    return React.createElement(QueryClientProvider, { client: queryClient }, children);
  };
}

const sampleSession: Session = {
  id: 'session-1',
  name: 'Original Session',
  summary: 'Original summary',
  tags: ['work', 'docs'],
  windows: [
    {
      id: 1,
      focused: true,
      incognito: false,
      state: 'normal',
      tabs: [
        {
          id: 10,
          index: 0,
          url: 'https://example.com',
          title: 'Example',
          pinned: false,
          active: true,
        },
      ],
    },
  ],
  tabCount: 1,
  windowCount: 1,
  createdAt: Date.now(),
  updatedAt: Date.now(),
};

describe('Modal accessibility', () => {
  it('renders with role="dialog", aria-modal="true", aria-labelledby, and accessible close button', () => {
    const onClose = vi.fn();
    render(
      <Modal isOpen={true} onClose={onClose} title="Test Dialog">
        <p>Dialog body</p>
      </Modal>
    );

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    const labelledBy = dialog.getAttribute('aria-labelledby');
    expect(labelledBy).toBeTruthy();
    expect(document.getElementById(labelledBy!)).toHaveTextContent('Test Dialog');

    const closeButton = screen.getByRole('button', { name: /close/i });
    fireEvent.click(closeButton);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes when Escape is pressed', () => {
    const onClose = vi.fn();
    render(
      <Modal isOpen={true} onClose={onClose} title="Escape Dialog">
        <p>Body</p>
      </Modal>
    );

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('Dropdown accessibility', () => {
  it('does not wrap a trigger button inside a clickable div and closes on Escape', () => {
    const onAction = vi.fn();
    render(
      <Dropdown
        trigger={<button type="button" aria-label="More actions">Menu</button>}
        items={[{ label: 'Edit', onClick: onAction }]}
      />
    );

    const triggerButton = screen.getByRole('button', { name: 'More actions' });
    // Ensure trigger is not nested inside an interactive div
    expect(triggerButton.parentElement?.onclick).toBeNull();
    expect(triggerButton).toHaveAttribute('aria-haspopup', 'menu');
    expect(triggerButton).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(triggerButton);
    expect(triggerButton).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('menu')).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(triggerButton).toHaveAttribute('aria-expanded', 'false');
  });

  it('invokes item onClick and closes menu', () => {
    const onAction = vi.fn();
    render(
      <Dropdown
        trigger={<button type="button" aria-label="More actions">Menu</button>}
        items={[{ label: 'Edit', onClick: onAction }]}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }));

    expect(onAction).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });
});

describe('SessionEditModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('resets unsaved form edits when closed and reopened for the same session', () => {
    const onClose = vi.fn();
    const onSave = vi.fn();
    const Wrapper = createWrapper();

    const { rerender } = render(
      <Wrapper>
        <SessionEditModal
          isOpen={true}
          session={sampleSession}
          onClose={onClose}
          onSave={onSave}
        />
      </Wrapper>
    );

    const nameInput = screen.getByLabelText('Session Name') as HTMLInputElement;
    const summaryInput = screen.getByLabelText('Summary (optional)') as HTMLTextAreaElement;
    const tagsInput = screen.getByLabelText('Tags (comma separated)') as HTMLInputElement;

    expect(nameInput.value).toBe('Original Session');
    expect(summaryInput.value).toBe('Original summary');
    expect(tagsInput.value).toBe('work, docs');

    // User modifies fields then cancels
    fireEvent.change(nameInput, { target: { value: 'Unsaved Draft' } });
    fireEvent.change(summaryInput, { target: { value: 'Draft summary' } });
    fireEvent.change(tagsInput, { target: { value: 'draft' } });

    expect(nameInput.value).toBe('Unsaved Draft');

    // Close modal
    rerender(
      <Wrapper>
        <SessionEditModal
          isOpen={false}
          session={sampleSession}
          onClose={onClose}
          onSave={onSave}
        />
      </Wrapper>
    );

    // Reopen modal with the exact same session reference
    rerender(
      <Wrapper>
        <SessionEditModal
          isOpen={true}
          session={sampleSession}
          onClose={onClose}
          onSave={onSave}
        />
      </Wrapper>
    );

    expect((screen.getByLabelText('Session Name') as HTMLInputElement).value).toBe('Original Session');
    expect((screen.getByLabelText('Summary (optional)') as HTMLTextAreaElement).value).toBe('Original summary');
    expect((screen.getByLabelText('Tags (comma separated)') as HTMLInputElement).value).toBe('work, docs');
  });

  it('saves trimmed tags and updated fields', () => {
    const onClose = vi.fn();
    const onSave = vi.fn();
    const Wrapper = createWrapper();

    render(
      <Wrapper>
        <SessionEditModal
          isOpen={true}
          session={sampleSession}
          onClose={onClose}
          onSave={onSave}
        />
      </Wrapper>
    );

    fireEvent.change(screen.getByLabelText('Session Name'), { target: { value: 'Updated Name' } });
    fireEvent.change(screen.getByLabelText('Tags (comma separated)'), { target: { value: ' alpha , beta , ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));

    expect(onSave).toHaveBeenCalledWith('session-1', {
      name: 'Updated Name',
      summary: 'Original summary',
      tags: ['alpha', 'beta'],
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('does not write a late AI result into another session', async () => {
    let finish!: (value: { success: true; name: string; aiType: 'chrome' }) => void;
    const spy = vi
      .spyOn(AIService.getInstance(), 'generateSessionName')
      .mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    const Wrapper = createWrapper();
    const modal = (session: Session) => (
      <Wrapper>
        <SessionEditModal isOpen session={session} onClose={() => {}} onSave={() => {}} />
      </Wrapper>
    );

    const { rerender } = render(modal(sampleSession));
    fireEvent.click(screen.getByTitle('Generate name with AI'));
    await waitFor(() => expect(finish).toBeDefined());

    rerender(modal({ ...sampleSession, id: 'session-2', name: 'Other Session' }));
    await act(async () => { finish({ success: true, name: 'Name for session 1', aiType: 'chrome' }); });
    await waitFor(() => expect(screen.getByTitle('Generate name with AI')).toBeEnabled());

    expect(screen.getByLabelText('Session Name')).toHaveValue('Other Session');
    spy.mockRestore();
  });
});
