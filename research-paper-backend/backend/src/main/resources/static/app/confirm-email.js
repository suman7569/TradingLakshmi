// Email-change landing page (AUTH_DESIGN 14.3). Token in the URL fragment (never sent to servers);
// posted only when the user presses Confirm, then removed from the address bar.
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
    fetch('/api/v1/account/email/confirm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: token }),
      credentials: 'omit',
      referrerPolicy: 'no-referrer'
    }).then(function (response) {
      history.replaceState(null, '', window.location.pathname);
      token = null;
      if (response.ok) {
        result.textContent = 'Email address changed. Use the new address to sign in from now on.';
      } else if (response.status === 409) {
        result.textContent = 'This email address is no longer available. Choose another one in the extension.';
      } else if (response.status === 429) {
        result.textContent = 'Too many attempts. Please try again later.';
      } else {
        result.textContent = 'This link is invalid or has expired. Start the change again in the extension.';
      }
    }).catch(function () {
      result.textContent = 'Could not reach the server. Please try again.';
      button.disabled = false;
    });
  });
})();
