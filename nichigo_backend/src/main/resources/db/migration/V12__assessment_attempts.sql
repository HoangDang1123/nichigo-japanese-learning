-- JPN-032 BE-2: Lesson Assessment attempts (start/resume, autosave, restart, expiry).
-- An attempt belongs to exactly one actor (User or Guest) and pins the exact Lesson revision plus the
-- drawn Question revisions. Grading columns exist for BE-3 and stay NULL until an attempt is submitted.

CREATE TABLE assessment_attempts (
    id UUID PRIMARY KEY,
    user_id UUID REFERENCES users(id) ON DELETE CASCADE,
    guest_id UUID REFERENCES guest_identities(id) ON DELETE CASCADE,
    lesson_id UUID NOT NULL,
    lesson_revision INT NOT NULL,
    status VARCHAR(12) NOT NULL DEFAULT 'in_progress'
        CHECK (status IN ('in_progress', 'submitted', 'abandoned', 'expired', 'stopped')),
    version INT NOT NULL DEFAULT 1 CHECK (version >= 1),
    started_at TIMESTAMPTZ NOT NULL,
    last_saved_at TIMESTAMPTZ,
    expires_at TIMESTAMPTZ NOT NULL,
    submitted_at TIMESTAMPTZ,
    ended_at TIMESTAMPTZ,
    score_percent INT CHECK (score_percent BETWEEN 0 AND 100),
    correct_count INT CHECK (correct_count >= 0),
    total_count INT CHECK (total_count >= 1),
    passed BOOLEAN,
    CHECK ((user_id IS NOT NULL) <> (guest_id IS NOT NULL)),
    CHECK (expires_at > started_at),
    CHECK ((status = 'submitted') = (submitted_at IS NOT NULL)),
    CHECK ((status = 'in_progress') = (ended_at IS NULL) OR status = 'submitted'),
    CHECK (status = 'submitted'
           OR (score_percent IS NULL AND correct_count IS NULL AND total_count IS NULL AND passed IS NULL)),
    FOREIGN KEY (lesson_id, lesson_revision)
        REFERENCES lesson_revision_assessments(lesson_id, lesson_revision) ON DELETE RESTRICT
);
-- At most one unfinished attempt per actor and Lesson (starting again resumes it).
CREATE UNIQUE INDEX ux_assessment_attempts_user_open ON assessment_attempts (user_id, lesson_id)
    WHERE status = 'in_progress' AND user_id IS NOT NULL;
CREATE UNIQUE INDEX ux_assessment_attempts_guest_open ON assessment_attempts (guest_id, lesson_id)
    WHERE status = 'in_progress' AND guest_id IS NOT NULL;
CREATE INDEX ix_assessment_attempts_expiry ON assessment_attempts (expires_at) WHERE status = 'in_progress';
CREATE INDEX ix_assessment_attempts_user_results ON assessment_attempts (user_id, lesson_id, submitted_at)
    WHERE status = 'submitted' AND user_id IS NOT NULL;
CREATE INDEX ix_assessment_attempts_guest_results ON assessment_attempts (guest_id, lesson_id, submitted_at)
    WHERE status = 'submitted' AND guest_id IS NOT NULL;
CREATE INDEX ix_assessment_attempts_lesson ON assessment_attempts (lesson_id, lesson_revision);

-- The drawn Questions. "id" is the attempt-scoped question identity exposed to clients (the same
-- Question may be drawn twice when the bank is smaller than the attempt size). "layout" holds the
-- per-attempt shuffle and opaque answer keys; it never changes after the attempt starts.
CREATE TABLE assessment_attempt_questions (
    id UUID PRIMARY KEY,
    attempt_id UUID NOT NULL REFERENCES assessment_attempts(id) ON DELETE CASCADE,
    position INT NOT NULL CHECK (position > 0),
    question_id UUID NOT NULL,
    question_revision INT NOT NULL,
    layout JSONB NOT NULL CHECK (jsonb_typeof(layout) = 'object'),
    UNIQUE (attempt_id, position),
    UNIQUE (attempt_id, id),
    FOREIGN KEY (question_id, question_revision)
        REFERENCES question_revisions(question_id, revision) ON DELETE RESTRICT
);
CREATE INDEX ix_assessment_attempt_questions_question ON assessment_attempt_questions (question_id, question_revision);

CREATE TABLE assessment_attempt_answers (
    attempt_id UUID NOT NULL,
    attempt_question_id UUID NOT NULL,
    answer JSONB NOT NULL CHECK (jsonb_typeof(answer) = 'object'),
    saved_at TIMESTAMPTZ NOT NULL,
    correct BOOLEAN,
    PRIMARY KEY (attempt_question_id),
    FOREIGN KEY (attempt_id, attempt_question_id)
        REFERENCES assessment_attempt_questions(attempt_id, id) ON DELETE CASCADE
);
CREATE INDEX ix_assessment_attempt_answers_attempt ON assessment_attempt_answers (attempt_id);

-- Integrity guards. Terminal attempts are frozen; identity columns never change; the drawn questions
-- and their layout never change; answers can only be written while the attempt is in progress
-- (BE-3 may set only "correct").
CREATE FUNCTION guard_assessment_attempt() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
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
CREATE TRIGGER guard_attempt BEFORE UPDATE ON assessment_attempts
    FOR EACH ROW EXECUTE FUNCTION guard_assessment_attempt();

CREATE FUNCTION guard_assessment_attempt_question() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        RAISE EXCEPTION 'drawn assessment questions are immutable' USING ERRCODE = '55000';
    END IF;
    -- DELETE is allowed only as part of removing the whole attempt (cascade from the attempt).
    IF EXISTS (SELECT 1 FROM assessment_attempts WHERE id = OLD.attempt_id) THEN
        RAISE EXCEPTION 'drawn assessment questions are immutable' USING ERRCODE = '55000';
    END IF;
    RETURN OLD;
END;
$$;
CREATE TRIGGER guard_attempt_question BEFORE UPDATE OR DELETE ON assessment_attempt_questions
    FOR EACH ROW EXECUTE FUNCTION guard_assessment_attempt_question();

CREATE FUNCTION guard_assessment_attempt_answer() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE s TEXT;
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF EXISTS (SELECT 1 FROM assessment_attempts WHERE id = OLD.attempt_id) THEN
            RAISE EXCEPTION 'assessment answers cannot be deleted' USING ERRCODE = '55000';
        END IF;
        RETURN OLD;
    END IF;
    IF TG_OP = 'UPDATE' AND NEW.answer = OLD.answer AND NEW.saved_at = OLD.saved_at
       AND NEW.attempt_id = OLD.attempt_id AND NEW.attempt_question_id = OLD.attempt_question_id THEN
        RETURN NEW; -- grading marks only
    END IF;
    SELECT status INTO s FROM assessment_attempts WHERE id = NEW.attempt_id;
    IF s IS DISTINCT FROM 'in_progress' THEN
        RAISE EXCEPTION 'answers can only change while the attempt is in progress' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER guard_attempt_answer BEFORE INSERT OR UPDATE OR DELETE ON assessment_attempt_answers
    FOR EACH ROW EXECUTE FUNCTION guard_assessment_attempt_answer();
