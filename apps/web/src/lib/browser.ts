// Browser features that only exist on secure origins (HTTPS, localhost). On a LAN address over plain
// http (http://192.168.1.20:8420) they are missing, so each has a fallback that works everywhere.
// Also storage, which private windows and blocked site data take away.

/** A random UUID (version 4). `crypto.randomUUID` is secure-origin only; `getRandomValues` is not. */
export function randomId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40; // version 4
  bytes[8] = (bytes[8]! & 0x3f) | 0x80; // RFC 4122 variant
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Copies text to the clipboard; false when the browser refused. Without the Clipboard API (plain
 * http) it falls back to copying a selected, invisible text field, which still works from a click.
 */
export async function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Denied (or not allowed here): try the old way below.
    }
  }
  const previous = document.activeElement as HTMLElement | null;
  const field = document.createElement('textarea');
  field.value = text;
  field.setAttribute('readonly', '');
  field.style.position = 'fixed';
  field.style.opacity = '0';
  document.body.appendChild(field);
  field.focus();
  field.select();
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  }
  field.remove();
  previous?.focus?.();
  return copied;
}

/** A remembered setting of this browser; null when there is none or storage is not available. */
export function readSetting(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Remembers a setting where the browser allows it; otherwise it lasts as long as the page. */
export function writeSetting(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Blocked or full: nothing to remember it in.
  }
}

/** Leaves the app for another page (the OIDC provider); a function of its own so tests can stand in for it. */
export function leavePage(url: string): void {
  window.location.assign(url);
}
