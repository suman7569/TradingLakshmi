import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import { Badge, Tabs } from './components';

export type ShellStatus = 'ok' | 'warn' | 'error' | 'unknown';

export function GlobalStatusBar({
  backend,
  auth,
  kite,
  websocket,
  market,
}: {
  backend: ShellStatus;
  auth: ShellStatus;
  kite: ShellStatus;
  websocket: ShellStatus;
  market: ShellStatus;
}) {
  const items = [
    ['Backend', backend],
    ['Auth', auth],
    ['Kite', kite],
    ['WS', websocket],
    ['Market', market],
  ] as const;
  const labels: Record<ShellStatus, string> = {
    ok: 'OK',
    warn: 'Delayed',
    error: 'Error',
    unknown: 'Unknown',
  };
  return (
    <section className="global-status" aria-label="Global status" aria-live="polite">
      {items.map(([label, status]) => (
        <span key={label} className={`status-item status-${status}`}>
          <span aria-hidden="true">●</span> {label}: {labels[status]}
        </span>
      ))}
    </section>
  );
}

export function SidePanelShell({
  children,
  status,
  activeTab: controlledTab,
  onTabChange,
}: {
  children: ReactNode;
  status: Parameters<typeof GlobalStatusBar>[0];
  activeTab?: string;
  onTabChange?: (tab: string) => void;
}) {
  const [theme, setTheme] = useState<'system' | 'light' | 'dark'>('system');
  const [uncontrolledTab, setUncontrolledTab] = useState('chain');
  const activeTab = controlledTab ?? uncontrolledTab;
  const changeTab = onTabChange ?? setUncontrolledTab;

  useEffect(() => {
    if (theme === 'system') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand-row">
          <h1>Option Chain Learning Tool</h1>
          <Badge tone="neutral">Educational</Badge>
        </div>
        <label className="theme-control">
          <span>Theme</span>
          <select
            className="select"
            value={theme}
            onChange={(event) => setTheme(event.target.value as 'system' | 'light' | 'dark')}
          >
            <option value="system">System</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </label>
      </header>
      <nav className="app-nav" aria-label="Main navigation">
        <a href="#dashboard">Dashboard</a>
        <a href="#account">Account</a>
        <a href="#kite">Kite</a>
        <button type="button" onClick={() => chrome.runtime.openOptionsPage()}>
          Settings
        </button>
      </nav>
      <GlobalStatusBar {...status} />
      <Tabs
        value={activeTab}
        onChange={changeTab}
        items={[
          { id: 'chain', label: 'Chain' },
          { id: 'charts', label: 'Charts' },
          { id: 'ai', label: 'AI' },
          { id: 'alerts', label: 'Alerts' },
          { id: 'journal', label: 'Journal' },
        ]}
      />
      <div id={`panel-${activeTab}`} role="tabpanel" aria-labelledby={`tab-${activeTab}`}>
        {children}
      </div>
    </div>
  );
}
