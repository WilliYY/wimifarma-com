-- Apply to wimifarma_core after its existing core_users schema.
BEGIN;

CREATE TABLE IF NOT EXISTS core_ponto_punches (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES core_users(id) ON DELETE RESTRICT,
    is_open BOOLEAN NOT NULL,
    punched_at TIMESTAMPTZ NOT NULL DEFAULT date_trunc('second', clock_timestamp())
);

CREATE INDEX IF NOT EXISTS core_ponto_punches_user_id_idx
    ON core_ponto_punches (user_id, id DESC);

CREATE INDEX IF NOT EXISTS core_ponto_punches_user_time_idx
    ON core_ponto_punches (user_id, punched_at, id);

ALTER TABLE core_ponto_punches ADD COLUMN IF NOT EXISTS actor_user_id BIGINT REFERENCES core_users(id) ON DELETE RESTRICT;
-- Existing punches keep their original times. New ones also retain when they were entered.
ALTER TABLE core_ponto_punches ADD COLUMN IF NOT EXISTS recorded_at TIMESTAMPTZ;
ALTER TABLE core_ponto_punches ALTER COLUMN recorded_at SET DEFAULT clock_timestamp();
ALTER TABLE core_ponto_punches ADD COLUMN IF NOT EXISTS origin_ip INET;
ALTER TABLE core_ponto_punches ADD COLUMN IF NOT EXISTS origin_device TEXT
    CHECK (origin_device IN ('mobile', 'tablet', 'desktop', 'unknown'));

CREATE TABLE IF NOT EXISTS core_ponto_notes (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES core_users(id) ON DELETE RESTRICT,
    day DATE NOT NULL,
    note TEXT NOT NULL CHECK (char_length(note) <= 300),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS core_ponto_notes_user_day_idx
    ON core_ponto_notes (user_id, day, id DESC);

CREATE TABLE IF NOT EXISTS core_ponto_days_off (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES core_users(id) ON DELETE RESTRICT,
    day DATE NOT NULL,
    day_off BOOLEAN NOT NULL,
    actor_user_id BIGINT NOT NULL REFERENCES core_users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

ALTER TABLE core_ponto_days_off ADD COLUMN IF NOT EXISTS paid_holiday BOOLEAN NOT NULL DEFAULT FALSE CHECK (NOT paid_holiday OR day_off);

CREATE INDEX IF NOT EXISTS core_ponto_days_off_user_day_idx
    ON core_ponto_days_off (user_id, day, id DESC);

CREATE TABLE IF NOT EXISTS core_ponto_adjustments (
    id BIGSERIAL PRIMARY KEY,
    punch_id BIGINT NOT NULL REFERENCES core_ponto_punches(id) ON DELETE RESTRICT,
    actor_user_id BIGINT NOT NULL REFERENCES core_users(id) ON DELETE RESTRICT,
    previous_at TIMESTAMPTZ NOT NULL,
    adjusted_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS core_ponto_adjustments_punch_idx
    ON core_ponto_adjustments (punch_id, id DESC);

CREATE TABLE IF NOT EXISTS core_ponto_reclassifications (
    id BIGSERIAL PRIMARY KEY,
    punch_id BIGINT NOT NULL REFERENCES core_ponto_punches(id) ON DELETE RESTRICT,
    actor_user_id BIGINT NOT NULL REFERENCES core_users(id) ON DELETE RESTRICT,
    previous_open BOOLEAN NOT NULL,
    adjusted_open BOOLEAN NOT NULL,
    confirmation_token TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    CHECK (previous_open <> adjusted_open)
);

CREATE INDEX IF NOT EXISTS core_ponto_reclassifications_punch_idx
    ON core_ponto_reclassifications (punch_id, id DESC);

CREATE TABLE IF NOT EXISTS core_ponto_undos (
    id BIGSERIAL PRIMARY KEY,
    punch_id BIGINT NOT NULL UNIQUE REFERENCES core_ponto_punches(id) ON DELETE RESTRICT,
    actor_user_id BIGINT NOT NULL REFERENCES core_users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE OR REPLACE VIEW core_ponto_effective_punches AS
SELECT punch.id, punch.user_id, COALESCE(reclassification.adjusted_open, punch.is_open) AS is_open,
       COALESCE(adjustment.adjusted_at, punch.punched_at) AS punched_at,
       adjustment.id IS NOT NULL OR reclassification.id IS NOT NULL OR punch.actor_user_id IS NOT NULL AS adjusted,
       host(punch.origin_ip) AS origin_ip, punch.origin_device, punch.actor_user_id IS NOT NULL AS manual
FROM core_ponto_punches punch
LEFT JOIN LATERAL (
    SELECT id, adjusted_at FROM core_ponto_adjustments
    WHERE punch_id = punch.id ORDER BY id DESC LIMIT 1
) adjustment ON true
LEFT JOIN LATERAL (
    SELECT id, adjusted_open FROM core_ponto_reclassifications
    WHERE punch_id = punch.id ORDER BY id DESC LIMIT 1
) reclassification ON true
WHERE NOT EXISTS (SELECT 1 FROM core_ponto_undos undo WHERE undo.punch_id = punch.id);

CREATE OR REPLACE FUNCTION core_ponto_prevent_mutation() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Batidas do Ponto sao imutaveis';
END;
$$;

DROP TRIGGER IF EXISTS core_ponto_append_only ON core_ponto_punches;
CREATE TRIGGER core_ponto_append_only
    BEFORE UPDATE OR DELETE OR TRUNCATE ON core_ponto_punches
    FOR EACH STATEMENT EXECUTE FUNCTION core_ponto_prevent_mutation();

DROP TRIGGER IF EXISTS core_ponto_adjustments_append_only ON core_ponto_adjustments;
CREATE TRIGGER core_ponto_adjustments_append_only
    BEFORE UPDATE OR DELETE OR TRUNCATE ON core_ponto_adjustments
    FOR EACH STATEMENT EXECUTE FUNCTION core_ponto_prevent_mutation();

DROP TRIGGER IF EXISTS core_ponto_days_off_append_only ON core_ponto_days_off;
CREATE TRIGGER core_ponto_days_off_append_only
    BEFORE UPDATE OR DELETE OR TRUNCATE ON core_ponto_days_off
    FOR EACH STATEMENT EXECUTE FUNCTION core_ponto_prevent_mutation();

DROP TRIGGER IF EXISTS core_ponto_reclassifications_append_only ON core_ponto_reclassifications;
CREATE TRIGGER core_ponto_reclassifications_append_only
    BEFORE UPDATE OR DELETE OR TRUNCATE ON core_ponto_reclassifications
    FOR EACH STATEMENT EXECUTE FUNCTION core_ponto_prevent_mutation();

DROP TRIGGER IF EXISTS core_ponto_undos_append_only ON core_ponto_undos;
CREATE TRIGGER core_ponto_undos_append_only
    BEFORE UPDATE OR DELETE OR TRUNCATE ON core_ponto_undos
    FOR EACH STATEMENT EXECUTE FUNCTION core_ponto_prevent_mutation();

DROP TRIGGER IF EXISTS core_ponto_notes_append_only ON core_ponto_notes;
CREATE TRIGGER core_ponto_notes_append_only
    BEFORE UPDATE OR DELETE OR TRUNCATE ON core_ponto_notes
    FOR EACH STATEMENT EXECUTE FUNCTION core_ponto_prevent_mutation();

-- A forgotten punch remains separate from worked hours until the master approves it.
CREATE TABLE IF NOT EXISTS core_ponto_requests (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES core_users(id) ON DELETE RESTRICT,
    requested_at TIMESTAMPTZ NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('entrada', 'saida')),
    state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'cancelled', 'approved', 'rejected')),
    revision BIGINT NOT NULL DEFAULT 1 CHECK (revision > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    reviewer_id BIGINT REFERENCES core_users(id) ON DELETE RESTRICT CHECK (reviewer_id <> user_id),
    reviewed_at TIMESTAMPTZ,
    punch_id BIGINT UNIQUE REFERENCES core_ponto_punches(id) ON DELETE RESTRICT,
    CHECK ((state = 'approved') = (punch_id IS NOT NULL)),
    CHECK ((state IN ('approved', 'rejected')) = (reviewer_id IS NOT NULL)),
    CHECK ((reviewed_at IS NULL) = (reviewer_id IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS core_ponto_requests_pending_time_idx
    ON core_ponto_requests (user_id, requested_at) WHERE state = 'pending';
CREATE INDEX IF NOT EXISTS core_ponto_requests_reviewed_idx
    ON core_ponto_requests (user_id, reviewed_at DESC, id DESC) WHERE reviewed_at IS NOT NULL;

COMMIT;
