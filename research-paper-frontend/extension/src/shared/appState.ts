export const APP_STATES = [
  'offline',
  'vault-locked',
  'kite-expired',
  'disconnected',
  'error',
  'holiday',
  'market-closed',
  'pre-open',
  'stale',
  'token-expired',
  'backend-down',
  'loading',
  'empty',
] as const;
export type AppState = (typeof APP_STATES)[number];

export const APP_SCREENS = [
  'welcome',
  'register',
  'verify',
  'login',
  'forgot-reset',
  'account',
  'kite-wizard',
  'vault-unlock',
  'chain',
  'charts',
  'ai',
  'alerts',
  'journal',
  'settings',
  'about',
  'onboarding',
  'popup',
  'order-handoff',
] as const;
export type AppScreen = (typeof APP_SCREENS)[number];

export type StateEffect =
  'banner' | 'inline' | 'replace' | 'dimmed' | 'skeleton' | 'empty' | 'normal' | 'none';

const priority: readonly AppState[] = APP_STATES;

export interface StateFacts {
  online: boolean;
  kite:
    'LOCKED' | 'EXPIRED' | 'DISCONNECTED' | 'CONNECTED' | 'ERROR' | 'NOT_CONFIGURED' | 'CONNECTING';
  market: 'open' | 'pre-open' | 'closed' | 'holiday' | 'special' | 'unknown';
  stale: boolean;
  backend: 'ok' | 'token-expired' | 'down';
  loading: boolean;
  empty: boolean;
  screenError: boolean;
}

export function resolveAppState(facts: StateFacts): AppState | null {
  const active = new Set<AppState>();
  if (!facts.online) active.add('offline');
  if (facts.kite === 'LOCKED') active.add('vault-locked');
  if (facts.kite === 'EXPIRED') active.add('kite-expired');
  if (facts.kite === 'DISCONNECTED' || facts.kite === 'NOT_CONFIGURED') active.add('disconnected');
  if (facts.kite === 'ERROR' || facts.screenError) active.add('error');
  if (facts.market === 'holiday') active.add('holiday');
  if (facts.market === 'closed' || facts.market === 'unknown') active.add('market-closed');
  if (facts.market === 'pre-open') active.add('pre-open');
  if (facts.stale) active.add('stale');
  if (facts.backend === 'token-expired') active.add('token-expired');
  if (facts.backend === 'down') active.add('backend-down');
  if (facts.loading) active.add('loading');
  if (facts.empty) active.add('empty');
  return priority.find((state) => active.has(state)) ?? null;
}

const ALL = Object.fromEntries(APP_STATES.map((state) => [state, 'normal'])) as Record<
  AppState,
  StateEffect
>;
const matrix: Record<AppScreen, Record<AppState, StateEffect>> = {
  welcome: { ...ALL, offline: 'inline', 'backend-down': 'inline', error: 'inline' },
  register: {
    ...ALL,
    offline: 'inline',
    'backend-down': 'inline',
    error: 'inline',
    loading: 'skeleton',
  },
  verify: {
    ...ALL,
    offline: 'inline',
    'backend-down': 'inline',
    error: 'inline',
    loading: 'skeleton',
  },
  login: {
    ...ALL,
    offline: 'inline',
    'backend-down': 'inline',
    error: 'inline',
    loading: 'skeleton',
    'token-expired': 'inline',
  },
  'forgot-reset': {
    ...ALL,
    offline: 'inline',
    'backend-down': 'inline',
    error: 'inline',
    loading: 'skeleton',
  },
  account: {
    ...ALL,
    offline: 'replace',
    'backend-down': 'replace',
    error: 'inline',
    loading: 'skeleton',
    empty: 'empty',
    'token-expired': 'replace',
  },
  'kite-wizard': {
    ...ALL,
    offline: 'inline',
    error: 'inline',
    loading: 'skeleton',
    'vault-locked': 'replace',
    'kite-expired': 'inline',
  },
  'vault-unlock': { ...ALL, offline: 'normal', error: 'inline', loading: 'skeleton' },
  chain: {
    ...ALL,
    offline: 'dimmed',
    error: 'banner',
    loading: 'skeleton',
    empty: 'inline',
    'vault-locked': 'replace',
    disconnected: 'replace',
    stale: 'banner',
    'kite-expired': 'dimmed',
    'market-closed': 'dimmed',
    'pre-open': 'dimmed',
    holiday: 'dimmed',
    'backend-down': 'banner',
    'token-expired': 'banner',
  },
  charts: {
    ...ALL,
    offline: 'dimmed',
    error: 'inline',
    loading: 'skeleton',
    empty: 'inline',
    'vault-locked': 'replace',
    disconnected: 'replace',
    stale: 'banner',
    'kite-expired': 'dimmed',
    'market-closed': 'dimmed',
    'pre-open': 'dimmed',
    holiday: 'dimmed',
    'backend-down': 'none',
    'token-expired': 'banner',
  },
  ai: {
    ...ALL,
    offline: 'inline',
    error: 'inline',
    loading: 'skeleton',
    empty: 'inline',
    'vault-locked': 'replace',
    disconnected: 'inline',
    stale: 'inline',
    'kite-expired': 'inline',
    'market-closed': 'inline',
    'pre-open': 'inline',
    holiday: 'inline',
    'backend-down': 'none',
    'token-expired': 'none',
  },
  alerts: {
    ...ALL,
    offline: 'inline',
    error: 'inline',
    loading: 'skeleton',
    empty: 'empty',
    'vault-locked': 'inline',
    disconnected: 'inline',
    stale: 'inline',
    'kite-expired': 'inline',
    'market-closed': 'inline',
    'pre-open': 'inline',
    holiday: 'inline',
    'backend-down': 'inline',
    'token-expired': 'inline',
  },
  journal: {
    ...ALL,
    error: 'inline',
    loading: 'skeleton',
    empty: 'empty',
    'vault-locked': 'normal',
    disconnected: 'normal',
    stale: 'none',
    'kite-expired': 'normal',
    'market-closed': 'normal',
    'pre-open': 'normal',
    holiday: 'normal',
    'backend-down': 'none',
    'token-expired': 'none',
  },
  settings: {
    ...ALL,
    offline: 'inline',
    error: 'inline',
    loading: 'skeleton',
    'vault-locked': 'inline',
    disconnected: 'inline',
    stale: 'none',
    'kite-expired': 'inline',
    'market-closed': 'none',
    'pre-open': 'none',
    holiday: 'none',
    'backend-down': 'inline',
    'token-expired': 'inline',
  },
  about: {
    ...ALL,
    offline: 'normal',
    error: 'normal',
    loading: 'normal',
    empty: 'normal',
    'vault-locked': 'normal',
    disconnected: 'normal',
    stale: 'normal',
    'kite-expired': 'normal',
    'market-closed': 'normal',
    'pre-open': 'normal',
    holiday: 'normal',
    'backend-down': 'normal',
    'token-expired': 'normal',
  },
  onboarding: {
    ...ALL,
    offline: 'normal',
    error: 'normal',
    loading: 'normal',
    empty: 'normal',
    'vault-locked': 'normal',
    disconnected: 'normal',
    stale: 'normal',
    'kite-expired': 'normal',
    'market-closed': 'normal',
    'pre-open': 'normal',
    holiday: 'normal',
    'backend-down': 'normal',
    'token-expired': 'normal',
  },
  popup: {
    ...ALL,
    offline: 'normal',
    error: 'inline',
    loading: 'skeleton',
    empty: 'none',
    'vault-locked': 'inline',
    disconnected: 'inline',
    stale: 'inline',
    'kite-expired': 'inline',
    'market-closed': 'inline',
    'pre-open': 'inline',
    holiday: 'inline',
    'backend-down': 'inline',
    'token-expired': 'inline',
  },
  'order-handoff': {
    ...ALL,
    offline: 'inline',
    error: 'inline',
    empty: 'inline',
    loading: 'none',
    'vault-locked': 'normal',
    disconnected: 'normal',
    stale: 'inline',
    'kite-expired': 'normal',
    'market-closed': 'inline',
    'pre-open': 'normal',
    holiday: 'inline',
    'backend-down': 'none',
    'token-expired': 'none',
  },
};

export function stateEffect(screen: AppScreen, state: AppState): StateEffect {
  return matrix[screen][state];
}

export function isLiveEligible(input: {
  websocketConnected: boolean;
  marketOpen: boolean;
  dataFresh: boolean;
}): boolean {
  return input.websocketConnected && input.marketOpen && input.dataFresh;
}

export function liveIndicatorText(input: Parameters<typeof isLiveEligible>[0]): string {
  return isLiveEligible(input) ? 'LIVE: ON' : 'LIVE: OFF';
}
