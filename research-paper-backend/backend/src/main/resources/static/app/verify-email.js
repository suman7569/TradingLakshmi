// Verification landing page (AUTH_DESIGN 3). The token is in the URL fragment, which browsers never
// send to servers. It is posted only when the user presses Confirm, then removed from the address bar.
(function () {
  'use strict';
  var token = new URLSearchParams(window.location.hash.slice(1)).get('token');
  var button = document.getElementById('confirm');
  var result = document.getElementById('result');
  if (!token) {
    button.disabled = true;
    result.textContent = 'This link is incomplete. Open the link from the email again.';
    return;
  }
  button.addEventListener('click', function () {
    button.disabled = true;
    result.textContent = 'Confirming...';
    fetch('/api/v1/auth/verify-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: token }),
      credentials: 'omit',
      referrerPolicy: 'no-referrer'
    }).then(function (response) {
      history.replaceState(null, '', window.location.pathname);
      token = null;
      if (response.ok) {
        result.textContent = 'Email verified. Return to the extension and use Forgot password to set your sign-in password.';
      } else if (response.status === 429) {
        result.textContent = 'Too many attempts. Please try again later.';
        button.disabled = false;
      } else {
        result.textContent = 'This link is invalid or has expired. Request a new one in the extension.';
      }
    }).catch(function () {
      result.textContent = 'Could not reach the server. Please try again.';
      button.disabled = false;
    });
  });
})();
