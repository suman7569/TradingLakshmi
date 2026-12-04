// Side panel = the main app (FRONTEND_DESIGN 1). Step 3.8: account flow; the Step 2.2 wiring
// check stays available under "Diagnostics" (the round-trip e2e uses it).
import { useEffect, useMemo, useState } from 'react';
import { usePing } from '../shared/usePing';
import { AccountApiProvider, busAccountRequest } from './account/accountApi';
import { AccountApp } from './account/AccountApp';
import { KiteConnectionProvider } from './kite/kiteConnectionContext';
import { chromeKiteSetupDeps, KiteSetupProvider } from './kite/kiteSetupApi';
import { KiteSection } from './kite/KiteSection';
import { KiteStatusBar } from './kite/KiteStatusBar';
import { VaultSection } from './vault/VaultSection';
import { chromeMarketDeps, MarketProvider } from './market/marketApi';
import { InstrumentsSection } from './market/InstrumentsSection';
import { MarketStatusSection } from './market/MarketStatusSection';
import { OptionChainSection } from './market/OptionChainSection';
import { UniverseSection } from './market/UniverseSection';
import { ErrorBoundary } from '../shared/components';
import { SidePanelShell } from '../shared/SidePanelShell';
import { OnboardingTour } from './onboarding/OnboardingTour';

export function App(): React.JSX.Element {
  return (
    <ErrorBoundary>
      <AppContent />
    </ErrorBoundary>
  );
}

function AppContent(): React.JSX.Element {
  const request = useMemo(busAccountRequest, []);
  const kiteDeps = useMemo(chromeKiteSetupDeps, []);
  const marketDeps = useMemo(chromeMarketDeps, []);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [tourOpen, setTourOpen] = useState(
    () => localStorage.getItem('ui.onboarding.completed') !== 'completed',
  );
  // Step 3.9 (F6): read the deep link once, then remove the token from the address/history.
  const [initialHash] = useState(() => {
    const hash = window.location.hash;
    if (hash !== '') history.replaceState(null, '', window.location.pathname);
    return hash;
  });
  return (
    <main>
      <SidePanelShell
        status={{
          backend: 'unknown',
          auth: 'unknown',
          kite: 'unknown',
          websocket: 'unknown',
          market: 'unknown',
        }}
      >
      <OnboardingTour open={tourOpen} onClose={() => setTourOpen(false)} />
      <KiteSetupProvider value={kiteDeps}>
        <KiteConnectionProvider>
          {/* Step 4.3: status bar first (FRONTEND_DESIGN 2: status bar -> Reconnect / Unlock) */}
          {wizardOpen ? null : <KiteStatusBar />}
          <KiteSection onWizard={setWizardOpen} />
          {/* Step 4.5: vault lock/unlock, auto-lock, change passphrase, wipe */}
          {wizardOpen ? null : <VaultSection />}
          {/* Step 5.1: daily instrument list */}
          {wizardOpen ? null : (
            <MarketProvider value={marketDeps}>
              <MarketStatusSection />
              <InstrumentsSection />
              <UniverseSection />
              <OptionChainSection />
            </MarketProvider>
          )}
        </KiteConnectionProvider>
      </KiteSetupProvider>
      {wizardOpen ? null : (
        <AccountApiProvider value={request}>
          <AccountApp initialHash={initialHash} />
        </AccountApiProvider>
      )}
      <Diagnostics />
      </SidePanelShell>
    </main>
  );
}

function Diagnostics(): React.JSX.Element {
  const { state, ping } = usePing();
  useEffect(() => {
    ping();
  }, [ping]);
  return (
    <details className="diagnostics">
      <summary>Diagnostics</summary>
      <p>
        Round-trip:{' '}
        <strong
          data-testid="ping-status"
          className={state.status === 'ok' ? 'ok' : state.status === 'error' ? 'fail' : undefined}
        >
          {state.status}
        </strong>
        {state.status === 'ok' ? (
          <span data-testid="ping-ms"> ({state.roundTripMs} ms)</span>
        ) : null}
        {state.status === 'error' ? <span data-testid="ping-error"> - {state.message}</span> : null}
      </p>
      {state.status === 'ok' ? (
        <table aria-label="Ping hops">
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">Context</th>
              <th scope="col">Time</th>
            </tr>
          </thead>
          <tbody>
            {state.reply.hops.map((hop, index) => (
              <tr key={`${hop.context}-${String(index)}`} data-testid="ping-hop">
                <td>{index + 1}</td>
                <td>{hop.context}</td>
                <td>{new Date(hop.at).toISOString().slice(11, 23)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      <button type="button" onClick={ping} disabled={state.status === 'pending'}>
        Ping again
      </button>
    </details>
  );
}
