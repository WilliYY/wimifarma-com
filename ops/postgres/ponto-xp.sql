-- Apply after ponto.sql. Existing punches deliberately receive no XP backfill.
BEGIN;
CREATE TABLE IF NOT EXISTS core_ponto_xp_outbox (
    punch_id BIGINT PRIMARY KEY REFERENCES core_ponto_punches(id) ON DELETE RESTRICT,
    actor_user_id BIGINT NOT NULL REFERENCES core_users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    synced_at TIMESTAMPTZ,
    attempts INTEGER NOT NULL DEFAULT 0,
    next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    last_error TEXT
);
CREATE INDEX IF NOT EXISTS core_ponto_xp_pending_idx
    ON core_ponto_xp_outbox (next_attempt_at, punch_id) WHERE synced_at IS NULL;
COMMIT;
