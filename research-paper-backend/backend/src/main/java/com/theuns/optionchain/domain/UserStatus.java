package com.theuns.optionchain.domain;

/** users.status (DATA_DESIGN 1.3; CHECK ck_users_status, case-sensitive). */
public enum UserStatus {
  PENDING_VERIFICATION,
  ACTIVE,
  DELETION_PENDING
}
