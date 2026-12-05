-- Remove credentials that may have been chosen by an unverified registrant and invalidate any
-- sessions that could have been created after the vulnerable verification flow.
UPDATE refresh_tokens rt
JOIN users u ON u.id = rt.user_id
SET rt.revoked_at = UTC_TIMESTAMP(6),
    rt.revoke_reason = 'PASSWORD_RESET'
WHERE u.password_hash IS NOT NULL
  AND rt.revoked_at IS NULL;

UPDATE users
SET password_hash = NULL,
    token_version = token_version + 1,
    updated_at = UTC_TIMESTAMP(6)
WHERE password_hash IS NOT NULL;
