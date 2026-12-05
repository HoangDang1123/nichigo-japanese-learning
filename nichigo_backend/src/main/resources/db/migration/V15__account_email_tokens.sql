-- ADR-028: email verification and password reset (contract and choices DELEGATED — PENDING PO REVIEW, ADR-031).
-- Only a SHA-256 hash of each token is stored. A token is single use (used_at) and short lived (expires_at).
-- Existing accounts stay unverified (email_verified_at NULL): there is no proof they own the mailbox, and
-- verification is a reminder, not a gate, so nothing breaks for them.

ALTER TABLE users ADD COLUMN email_verified_at TIMESTAMPTZ;

CREATE TABLE account_tokens (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    purpose VARCHAR(32) NOT NULL,
    token_hash CHAR(64) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    CONSTRAINT ck_account_tokens_purpose CHECK (purpose IN ('email_verification', 'password_reset'))
);

CREATE UNIQUE INDEX ux_account_tokens_hash ON account_tokens (token_hash);
CREATE INDEX ix_account_tokens_user_purpose ON account_tokens (user_id, purpose) WHERE used_at IS NULL;
CREATE INDEX ix_account_tokens_expires ON account_tokens (expires_at);
