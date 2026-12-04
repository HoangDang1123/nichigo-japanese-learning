-- JPN-012: Guest data claim at sign-up (ADR-027; contract and choices DELEGATED — PENDING PO REVIEW, ADR-031).
-- A claimed Guest identity stays as an unusable shell that records who claimed it. It keeps the Guest
-- Lesson unlock history (Users have no quota, so the history is informational) and is removed together
-- with the claiming account. Claimed shells are excluded from the 90-day Guest retention cleanup.

ALTER TABLE guest_identities
    ADD COLUMN claimed_at TIMESTAMPTZ,
    ADD COLUMN claimed_by_user_id UUID REFERENCES users(id) ON DELETE CASCADE,
    ADD CONSTRAINT ck_guest_identities_claim CHECK ((claimed_at IS NULL) = (claimed_by_user_id IS NULL));
CREATE INDEX ix_guest_identities_claimed_by ON guest_identities (claimed_by_user_id)
    WHERE claimed_by_user_id IS NOT NULL;

-- Attempt guard (V12) gains exactly one exception: a Guest-to-User transfer of an attempt (any status)
-- to the User that claimed that Guest, with every other column unchanged. Everything else is as in V12.
CREATE OR REPLACE FUNCTION guard_assessment_attempt() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.guest_id IS NOT NULL AND OLD.user_id IS NULL
       AND NEW.guest_id IS NULL AND NEW.user_id IS NOT NULL
       AND (to_jsonb(NEW) - 'user_id' - 'guest_id') = (to_jsonb(OLD) - 'user_id' - 'guest_id')
       AND EXISTS (SELECT 1 FROM guest_identities g
                   WHERE g.id = OLD.guest_id AND g.claimed_by_user_id = NEW.user_id) THEN
        RETURN NEW;
    END IF;
    IF OLD.status <> 'in_progress' THEN
        RAISE EXCEPTION 'finished assessment attempts are immutable' USING ERRCODE = '55000';
    END IF;
    IF NEW.id <> OLD.id OR NEW.lesson_id <> OLD.lesson_id OR NEW.lesson_revision <> OLD.lesson_revision
       OR NEW.started_at <> OLD.started_at
       OR NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.guest_id IS DISTINCT FROM OLD.guest_id THEN
        RAISE EXCEPTION 'assessment attempt identity is immutable' USING ERRCODE = '55000';
    END IF;
    IF NEW.version < OLD.version THEN
        RAISE EXCEPTION 'assessment attempt version cannot decrease' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
END;
$$;
