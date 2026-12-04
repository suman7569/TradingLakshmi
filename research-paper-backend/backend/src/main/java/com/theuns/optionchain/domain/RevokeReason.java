package com.theuns.optionchain.domain;

/** refresh_tokens.revoke_reason (DATA_DESIGN 1.7, CHECK ck_rt_reason). */
public enum RevokeReason {
  LOGOUT,
  LOGOUT_ALL,
  SESSION_REVOKED,
  REUSE,
  PASSWORD_CHANGED,
  PASSWORD_RESET,
  MFA_DISABLED,
  FAMILY_LIMIT,
  ACCOUNT_DELETION
}
