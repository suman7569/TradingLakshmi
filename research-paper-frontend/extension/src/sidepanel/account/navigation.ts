// Side-panel screens (FRONTEND_DESIGN 2-3). A tiny state router; a hash deep link
// (#/reset?token=...) opens the Reset screen with the token filled in.
export type Screen =
  | { name: 'welcome' }
  | { name: 'register' }
  | { name: 'verify'; email: string }
  | { name: 'login'; notice?: string }
  | { name: 'forgot' }
  | { name: 'reset'; token: string }
  | { name: 'cancelDeletion'; email: string }
  | { name: 'account' };

export type Navigate = (screen: Screen) => void;

/** `#/reset?token=<43 chars>` (also accepts a pasted reset link) -> Reset screen. */
export function screenFromHash(hash: string): Screen | null {
  const match = /^#\/reset\?(.*)$/.exec(hash);
  if (match === null) return null;
  const token = new URLSearchParams(match[1]).get('token') ?? '';
  return { name: 'reset', token };
}

/** Token from what the user pasted: a full reset link (#token=...) or the bare token. */
export function tokenFromInput(input: string): string {
  const trimmed = input.trim();
  const fragment = /[#&?]token=([A-Za-z0-9_-]+)/.exec(trimmed);
  return fragment?.[1] ?? trimmed;
}

/** a•••@example.com - the address shown on the verify notice (FRONTEND_DESIGN 3.3). */
export function maskEmail(email: string): string {
  const [local = '', domain = ''] = email.split('@');
  return `${local.slice(0, 1)}•••@${domain}`;
}
