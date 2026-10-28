import { afterEach, describe, expect, it, vi } from 'vitest';
import { idSchema } from '@itinera/shared';
import { copyText, randomId } from './browser';

// What a browser offers on plain http at a LAN address (no secure context).
describe('without a secure context', () => {
  afterEach(() => vi.restoreAllMocks());

  it('still makes random v4 UUIDs the server accepts', () => {
    Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true });
    try {
      const ids = new Set(Array.from({ length: 50 }, randomId));
      expect(ids.size).toBe(50);
      for (const id of ids) {
        expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
        expect(idSchema.safeParse(id).success).toBe(true);
      }
    } finally {
      delete (crypto as { randomUUID?: unknown }).randomUUID;
    }
  });

  it('copies through a selected text field when there is no Clipboard API', async () => {
    const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    const exec = vi.fn((command: string) => {
      expect(command).toBe('copy');
      expect((document.activeElement as HTMLTextAreaElement).value).toBe('http://10.6.0.10:8420/share/x');
      return true;
    });
    document.execCommand = exec;
    const button = document.createElement('button');
    document.body.appendChild(button);
    button.focus();
    try {
      expect(await copyText('http://10.6.0.10:8420/share/x')).toBe(true);
      expect(exec).toHaveBeenCalledOnce();
      // Nothing left behind, and focus is back where it was.
      expect(document.querySelector('textarea')).toBeNull();
      expect(button).toHaveFocus();
      exec.mockReturnValue(false);
      expect(await copyText('x')).toBe(false);
    } finally {
      button.remove();
      if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
      else delete (navigator as { clipboard?: unknown }).clipboard;
    }
  });
});
