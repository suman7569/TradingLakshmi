// Extension badge for the Kite connection state (Step 4.3, KITE-08). Pure: the service worker
// passes the result to chrome.action. Colours are the FRONTEND_DESIGN 6 tokens (light theme):
// --up (blue) live, --down (vermillion) needs attention, --text-muted (grey) idle. The badge is a
// hint only - the title (tooltip) and the side-panel status bar carry the words (WCAG: never colour
// alone).
import type { KiteStatus } from '@ocl/shared';

export interface BadgeSpec {
  /** At most 4 characters (Chrome shows about that many). */
  text: string;
  color: string;
  title: string;
}

const BLUE = '#0B5FA0';
const VERMILLION = '#A84300';
const GREY = '#555E69';
const APP = 'Option Chain Learning Tool';

export function badgeFor(status: KiteStatus): BadgeSpec {
  const locked = status.vaultUnlocked ? '' : ' (vault locked)';
  switch (status.state) {
    case 'NOT_CONFIGURED':
      return { text: '', color: GREY, title: `${APP} - Kite not set up` };
    case 'LOCKED':
      return { text: 'LOCK', color: GREY, title: `${APP} - vault locked, Kite not connected` };
    case 'DISCONNECTED':
      return { text: 'OFF', color: GREY, title: `${APP} - Kite not connected` };
    case 'CONNECTING':
      return { text: '...', color: GREY, title: `${APP} - connecting to Kite` };
    case 'CONNECTED':
      return { text: 'ON', color: BLUE, title: `${APP} - Kite connected${locked}` };
    case 'EXPIRED':
      return {
        text: 'EXP',
        color: VERMILLION,
        title: `${APP} - Kite session ended, open the app to reconnect`,
      };
    case 'ERROR':
      return { text: 'ERR', color: VERMILLION, title: `${APP} - Kite connection problem` };
  }
}
