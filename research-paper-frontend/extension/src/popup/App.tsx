// Popup = quick status + "Open app" (FRONTEND_DESIGN 1, 3.13). Step 2.2 skeleton.
import { useState } from 'react';

export function App(): React.JSX.Element {
  const [error, setError] = useState<string | null>(null);
  const openApp = (): void => {
    // sidePanel.open must run inside the click handler (user gesture), Chrome 116+.
    chrome.windows
      .getCurrent()
      .then((win) => {
        if (win.id === undefined) throw new Error('No current window');
        return chrome.sidePanel.open({ windowId: win.id });
      })
      .then(() => {
        window.close();
      })
      .catch((e: unknown) => {
        setError(e instanceof Error ? e.message : 'Could not open the side panel');
      });
  };
  return (
    <main style={{ minWidth: 240 }}>
      <p data-testid="popup-title">
        <strong>Option Chain Learning Tool</strong>
      </p>
      <p className="muted">Status will appear here (Kite, market, vault, account).</p>
      <button type="button" onClick={openApp}>
        Open app
      </button>
      {error !== null ? <p className="fail">{error}</p> : null}
    </main>
  );
}
