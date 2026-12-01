-- JPN-040: Lesson completion and last-opened tracking per actor (User or Guest).
-- Completion is keyed by the stable Lesson identity (not a revision) and is never revoked by the application.

CREATE TABLE lesson_completions (
    id UUID PRIMARY KEY,
    user_id UUID REFERENCES users(id) ON DELETE CASCADE,
    guest_id UUID REFERENCES guest_identities(id) ON DELETE CASCADE,
    lesson_id UUID NOT NULL REFERENCES lessons(id) ON DELETE RESTRICT,
    completed_at TIMESTAMPTZ NOT NULL,
    source VARCHAR(12) NOT NULL CHECK (source IN ('assessment', 'explicit')),
    assessment_attempt_id UUID REFERENCES assessment_attempts(id) ON DELETE SET NULL,
    CHECK ((user_id IS NOT NULL) <> (guest_id IS NOT NULL)),
    CHECK (source <> 'explicit' OR assessment_attempt_id IS NULL)
);
CREATE UNIQUE INDEX ux_lesson_completions_user ON lesson_completions (user_id, lesson_id) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX ux_lesson_completions_guest ON lesson_completions (guest_id, lesson_id) WHERE guest_id IS NOT NULL;
CREATE INDEX ix_lesson_completions_lesson ON lesson_completions (lesson_id);

CREATE TABLE lesson_activity (
    user_id UUID REFERENCES users(id) ON DELETE CASCADE,
    guest_id UUID REFERENCES guest_identities(id) ON DELETE CASCADE,
    lesson_id UUID NOT NULL REFERENCES lessons(id) ON DELETE RESTRICT,
    last_opened_at TIMESTAMPTZ NOT NULL,
    CHECK ((user_id IS NOT NULL) <> (guest_id IS NOT NULL))
);
CREATE UNIQUE INDEX ux_lesson_activity_user ON lesson_activity (user_id, lesson_id) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX ux_lesson_activity_guest ON lesson_activity (guest_id, lesson_id) WHERE guest_id IS NOT NULL;
CREATE INDEX ix_lesson_activity_user_recent ON lesson_activity (user_id, last_opened_at DESC) WHERE user_id IS NOT NULL;
CREATE INDEX ix_lesson_activity_guest_recent ON lesson_activity (guest_id, last_opened_at DESC) WHERE guest_id IS NOT NULL;

-- Earlier passes become completions once: the earliest passing submission per actor and Lesson.
INSERT INTO lesson_completions (id, user_id, guest_id, lesson_id, completed_at, source, assessment_attempt_id)
SELECT DISTINCT ON (COALESCE(user_id, guest_id), lesson_id)
       gen_random_uuid(), user_id, guest_id, lesson_id, submitted_at, 'assessment', id
FROM assessment_attempts
WHERE status = 'submitted' AND passed
ORDER BY COALESCE(user_id, guest_id), lesson_id, submitted_at, id;
