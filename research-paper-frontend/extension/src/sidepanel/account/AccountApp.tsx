// Account flow of the side panel (Step 3.8): decides signed-in vs signed-out from the service
// worker, routes between screens, and handles the #/reset?token=... deep link.
import { useCallback, useEffect, useState } from 'react';
import { asAppError, useAccountApi } from './accountApi';
import { AccountScreen } from './AccountScreen';
import {
  CancelDeletionScreen,
  ForgotScreen,
  LoginScreen,
  RegisterScreen,
  ResetScreen,
  VerifyNoticeScreen,
  WelcomeScreen,
} from './AuthScreens';
import { Notice } from './forms';
import { type Screen, screenFromHash } from './navigation';

export function AccountApp({ initialHash = '' }: { initialHash?: string }): React.JSX.Element {
  const request = useAccountApi();
  const [screen, setScreen] = useState<Screen | null>(null);
  const [startError, setStartError] = useState<string | null>(null);

  useEffect(() => {
    const deepLink = screenFromHash(initialHash);
    request('account.status', {}).then(
      (status) => {
        setScreen(status.signedIn ? { name: 'account' } : (deepLink ?? { name: 'welcome' }));
      },
      (raw: unknown) => {
        setStartError(asAppError(raw).userMessage);
        setScreen(deepLink ?? { name: 'welcome' });
      },
    );
  }, [request, initialHash]);

  const navigate = useCallback((next: Screen) => {
    setStartError(null);
    setScreen(next);
  }, []);
  const signedOut = useCallback((notice?: string) => {
    setScreen({ name: 'login', ...(notice === undefined ? {} : { notice }) });
  }, []);

  if (screen === null) return <p aria-busy="true">Loading...</p>;
  const back =
    screen.name !== 'welcome' && screen.name !== 'account' ? (
      <button
        type="button"
        className="link back"
        onClick={() => {
          navigate({ name: 'welcome' });
        }}
      >
        ← Back
      </button>
    ) : null;

  return (
    <div className="account-app">
      {back}
      {startError === null ? null : <Notice kind="error">{startError}</Notice>}
      {render(screen)}
    </div>
  );

  function render(s: Screen): React.JSX.Element {
    switch (s.name) {
      case 'welcome':
        return <WelcomeScreen navigate={navigate} />;
      case 'register':
        return <RegisterScreen navigate={navigate} />;
      case 'verify':
        return <VerifyNoticeScreen email={s.email} navigate={navigate} />;
      case 'login':
        return (
          <LoginScreen
            navigate={navigate}
            notice={s.notice}
            onSignedIn={() => {
              navigate({ name: 'account' });
            }}
          />
        );
      case 'forgot':
        return <ForgotScreen navigate={navigate} />;
      case 'reset':
        return <ResetScreen token={s.token} navigate={navigate} />;
      case 'cancelDeletion':
        return <CancelDeletionScreen email={s.email} navigate={navigate} />;
      case 'account':
        return <AccountScreen onSignedOut={signedOut} />;
    }
  }
}
