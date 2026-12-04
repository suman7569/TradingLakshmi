// Reset landing page (AUTH_DESIGN 14.2, 15.4). Token in the URL fragment; posted only on submit.
(function () {
  'use strict';
  var token = new URLSearchParams(window.location.hash.slice(1)).get('token');
  var form = document.getElementById('form');
  var button = document.getElementById('submit');
  var result = document.getElementById('result');
  var messages = {
    PASSWORD_TOO_SHORT: 'The password must have at least 12 characters.',
    PASSWORD_TOO_LONG: 'The password is too long (at most 128 characters).',
    PASSWORD_COMMON: 'This password is too common. Choose another one.',
    PASSWORD_CONTAINS_EMAIL: 'The password must not contain your email address.'
  };
  if (!token) {
    button.disabled = true;
    result.textContent = 'This link is incomplete. Open the link from the email again.';
    return;
  }
  form.addEventListener('submit', function (event) {
    event.preventDefault();
    var pw1 = document.getElementById('pw1').value;
    var pw2 = document.getElementById('pw2').value;
    if (pw1 !== pw2) {
      result.textContent = 'The two passwords are not the same.';
      return;
    }
    button.disabled = true;
    result.textContent = 'Saving...';
    fetch('/api/v1/auth/reset-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: token, newPassword: pw1 }),
      credentials: 'omit',
      referrerPolicy: 'no-referrer'
    }).then(function (response) {
      if (response.status === 204) {
        history.replaceState(null, '', window.location.pathname);
        token = null;
        form.hidden = true;
        result.textContent = 'Password changed. All devices were signed out - sign in again in the extension.';
        return;
      }
      return response.json().catch(function () { return {}; }).then(function (problem) {
        button.disabled = false;
        if (response.status === 429) {
          result.textContent = 'Too many attempts. Please try again later.';
        } else if (problem && problem.errors && problem.errors.length) {
          // Policy failure: the link is still valid, the user can try another password.
          result.textContent = problem.errors.map(function (e) {
            return messages[e.code] || 'The password does not meet the rules.';
          }).join(' ');
        } else {
          history.replaceState(null, '', window.location.pathname);
          token = null;
          button.disabled = true;
          result.textContent = 'This link is invalid or has expired. Request a new one in the extension.';
        }
      });
    }).catch(function () {
      result.textContent = 'Could not reach the server. Please try again.';
      button.disabled = false;
    });
  });
})();
