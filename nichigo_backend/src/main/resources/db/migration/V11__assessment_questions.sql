-- JPN-032 BE-1: canonical Question entity, sealed Question revisions and the Lesson
-- assessment configuration with exact Question revision pins (package schema 1.2).
-- Follows the Item pattern from V4/V8: editable root, immutable sealed revisions, live Rights.

CREATE TABLE questions (
    id UUID PRIMARY KEY,
    stable_key TEXT NOT NULL UNIQUE,
    kind VARCHAR(16) NOT NULL
        CHECK (kind IN ('single_choice', 'matching_pairs', 'fill_blank', 'ordering', 'typed_answer')),
    payload JSONB NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
    rights_id UUID REFERENCES content_rights(id) ON DELETE RESTRICT,
    editorial_status VARCHAR(16) NOT NULL DEFAULT 'draft'
        CHECK (editorial_status IN ('draft', 'reviewed')),
    edit_version BIGINT NOT NULL DEFAULT 1 CHECK (edit_version > 0),
    published_revision INT CHECK (published_revision > 0),
    withdrawn_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX ix_questions_kind_key ON questions(kind, stable_key);

CREATE TABLE question_revisions (
    question_id UUID NOT NULL REFERENCES questions(id) ON DELETE RESTRICT,
    revision INT NOT NULL CHECK (revision > 0),
    kind VARCHAR(16) NOT NULL
        CHECK (kind IN ('single_choice', 'matching_pairs', 'fill_blank', 'ordering', 'typed_answer')),
    payload JSONB NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
    rights_id UUID NOT NULL REFERENCES content_rights(id) ON DELETE RESTRICT,
    published_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    sealed_at TIMESTAMPTZ,
    PRIMARY KEY (question_id, revision)
);
CREATE INDEX ix_question_revisions_kind ON question_revisions(kind, question_id, revision);

ALTER TABLE questions ADD CONSTRAINT fk_question_publication
    FOREIGN KEY (id, published_revision) REFERENCES question_revisions(question_id, revision) ON DELETE RESTRICT;

-- Editable Lesson assessment configuration (the bank is ordered; reuse beyond the bank is a runtime concern).
CREATE TABLE lesson_assessments (
    lesson_id UUID PRIMARY KEY REFERENCES lessons(id) ON DELETE RESTRICT,
    size INT NOT NULL CHECK (size >= 1),
    pass_percent INT NOT NULL CHECK (pass_percent = 80)
);

CREATE TABLE lesson_assessment_questions (
    lesson_id UUID NOT NULL REFERENCES lesson_assessments(lesson_id) ON DELETE RESTRICT,
    position INT NOT NULL CHECK (position > 0),
    question_id UUID NOT NULL REFERENCES questions(id) ON DELETE RESTRICT,
    PRIMARY KEY (lesson_id, position),
    UNIQUE (lesson_id, question_id)
);
CREATE INDEX ix_lesson_assessment_questions_question ON lesson_assessment_questions(question_id);

-- Frozen Lesson revision assessment: exact Question revision pins, ordered by bank position.
CREATE TABLE lesson_revision_assessments (
    lesson_id UUID NOT NULL,
    lesson_revision INT NOT NULL,
    size INT NOT NULL CHECK (size >= 1),
    pass_percent INT NOT NULL CHECK (pass_percent = 80),
    PRIMARY KEY (lesson_id, lesson_revision),
    FOREIGN KEY (lesson_id, lesson_revision) REFERENCES lesson_revisions(lesson_id, revision) ON DELETE RESTRICT
);

CREATE TABLE lesson_revision_assessment_questions (
    lesson_id UUID NOT NULL,
    lesson_revision INT NOT NULL,
    position INT NOT NULL CHECK (position > 0),
    question_id UUID NOT NULL,
    question_revision INT NOT NULL,
    PRIMARY KEY (lesson_id, lesson_revision, position),
    UNIQUE (lesson_id, lesson_revision, question_id),
    FOREIGN KEY (lesson_id, lesson_revision)
        REFERENCES lesson_revision_assessments(lesson_id, lesson_revision) ON DELETE RESTRICT,
    FOREIGN KEY (question_id, question_revision)
        REFERENCES question_revisions(question_id, revision) ON DELETE RESTRICT
);
CREATE INDEX ix_lesson_revision_assessment_questions_target
    ON lesson_revision_assessment_questions(question_id, question_revision);

-- Operator tables accept the new editorial entity kind.
DO $$
DECLARE c RECORD;
BEGIN
    FOR c IN SELECT conrelid::regclass AS tbl, conname FROM pg_constraint
             WHERE contype = 'c'
               AND conrelid IN ('content_editorial_ownership'::regclass,
                                'content_language_reviews'::regclass,
                                'content_publication_audit'::regclass)
               AND pg_get_constraintdef(oid) LIKE '%entity_kind%' LOOP
        EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', c.tbl, c.conname);
    END LOOP;
END;
$$;
ALTER TABLE content_editorial_ownership ADD CONSTRAINT content_editorial_ownership_entity_kind_check
    CHECK (entity_kind IN ('media', 'item', 'question', 'lesson', 'path'));
ALTER TABLE content_language_reviews ADD CONSTRAINT content_language_reviews_entity_kind_check
    CHECK (entity_kind IN ('media', 'item', 'question', 'lesson', 'path'));
ALTER TABLE content_publication_audit ADD CONSTRAINT content_publication_audit_entity_kind_check
    CHECK (entity_kind IN ('media', 'item', 'question', 'lesson', 'path'));

-- Live eligibility of one exact Question revision: sealed, not withdrawn, Rights currently cleared.
CREATE FUNCTION question_revision_public(p_question UUID, p_revision INT) RETURNS BOOLEAN
LANGUAGE SQL STABLE AS $$
    SELECT EXISTS (
        SELECT 1 FROM questions q JOIN question_revisions qr
          ON qr.question_id = q.id AND qr.revision = p_revision
        JOIN content_rights r ON r.id = qr.rights_id
        WHERE q.id = p_question AND q.withdrawn_at IS NULL AND qr.sealed_at IS NOT NULL
          AND r.clearance_status = 'cleared'
    );
$$;

-- True when the Lesson revision has an assessment and every pinned Question revision is still eligible.
-- Used by the Assessment runtime; it deliberately does not change lesson_revision_public.
CREATE FUNCTION lesson_assessment_available(p_lesson UUID, p_revision INT) RETURNS BOOLEAN
LANGUAGE SQL STABLE AS $$
    SELECT EXISTS (SELECT 1 FROM lesson_revision_assessments a
                   WHERE a.lesson_id = p_lesson AND a.lesson_revision = p_revision)
       AND NOT EXISTS (
            SELECT 1 FROM lesson_revision_assessment_questions aq
            WHERE aq.lesson_id = p_lesson AND aq.lesson_revision = p_revision
              AND NOT question_revision_public(aq.question_id, aq.question_revision)
       );
$$;

-- Sealing: Question revisions follow the generic root guard; a Lesson revision additionally needs
-- a non-empty bank of eligible pinned Question revisions when it has an assessment.
CREATE OR REPLACE FUNCTION guard_revision_root() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE rights_status TEXT;
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.sealed_at IS NOT NULL THEN
            RAISE EXCEPTION 'new revisions must begin unsealed' USING ERRCODE = '55000';
        END IF;
        RETURN NEW;
    ELSIF TG_OP = 'UPDATE' AND OLD.sealed_at IS NULL AND NEW.sealed_at IS NOT NULL
        AND (to_jsonb(OLD) - 'sealed_at') = (to_jsonb(NEW) - 'sealed_at') THEN
        SELECT clearance_status INTO rights_status FROM content_rights
          WHERE id = NEW.rights_id FOR SHARE;
        IF rights_status <> 'cleared' THEN
            RAISE EXCEPTION 'all publication rights must be cleared before sealing'
              USING ERRCODE = '55000';
        END IF;
        IF TG_TABLE_NAME = 'content_item_revisions' THEN
            IF EXISTS (
                SELECT 1 FROM content_item_revision_media im
                WHERE im.item_id = NEW.item_id AND im.item_revision = NEW.revision
                  AND NOT media_revision_public(im.media_id, im.media_revision)
            ) THEN
                RAISE EXCEPTION 'item references unavailable media' USING ERRCODE = '55000';
            END IF;
        ELSIF TG_TABLE_NAME = 'lesson_revisions' THEN
            IF EXISTS (
                SELECT 1 FROM lesson_revision_items li
                WHERE li.lesson_id = NEW.lesson_id AND li.lesson_revision = NEW.revision
                  AND NOT item_revision_public(li.item_id, li.item_revision)
            ) THEN
                RAISE EXCEPTION 'lesson references unavailable items' USING ERRCODE = '55000';
            END IF;
            IF EXISTS (
                SELECT 1 FROM lesson_revision_assessment_questions aq
                WHERE aq.lesson_id = NEW.lesson_id AND aq.lesson_revision = NEW.revision
                  AND NOT question_revision_public(aq.question_id, aq.question_revision)
            ) THEN
                RAISE EXCEPTION 'lesson references unavailable questions' USING ERRCODE = '55000';
            END IF;
            IF EXISTS (
                SELECT 1 FROM lesson_revision_assessments a
                WHERE a.lesson_id = NEW.lesson_id AND a.lesson_revision = NEW.revision
                  AND NOT EXISTS (
                      SELECT 1 FROM lesson_revision_assessment_questions aq
                      WHERE aq.lesson_id = a.lesson_id AND aq.lesson_revision = a.lesson_revision)
            ) THEN
                RAISE EXCEPTION 'lesson assessment needs at least one question' USING ERRCODE = '55000';
            END IF;
        ELSIF TG_TABLE_NAME = 'path_revisions' THEN
            IF EXISTS (SELECT 1 FROM path_revision_stages s JOIN content_rights r ON r.id = s.rights_id
                       WHERE s.path_id = NEW.path_id AND s.path_revision = NEW.revision
                         AND r.clearance_status <> 'cleared')
               OR EXISTS (SELECT 1 FROM path_revision_chapters c JOIN content_rights r ON r.id = c.rights_id
                          WHERE c.path_id = NEW.path_id AND c.path_revision = NEW.revision
                            AND r.clearance_status <> 'cleared')
               OR EXISTS (SELECT 1 FROM path_revision_lessons pl
                          WHERE pl.path_id = NEW.path_id AND pl.path_revision = NEW.revision
                            AND NOT lesson_revision_public(pl.lesson_id, pl.lesson_revision)) THEN
                RAISE EXCEPTION 'path references unavailable content or rights'
                  USING ERRCODE = '55000';
            END IF;
        END IF;
        RETURN NEW;
    END IF;
    RAISE EXCEPTION 'published revision roots are immutable except for sealing' USING ERRCODE = '55000';
END;
$$;
CREATE TRIGGER guard_revision BEFORE INSERT OR UPDATE OR DELETE ON question_revisions
    FOR EACH ROW EXECUTE FUNCTION guard_revision_root();

CREATE OR REPLACE FUNCTION guard_revision_child() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE is_unsealed BOOLEAN;
BEGIN
    IF TG_OP <> 'INSERT' THEN
        RAISE EXCEPTION 'published revision relationships are immutable' USING ERRCODE = '55000';
    END IF;
    IF TG_TABLE_NAME IN ('content_item_revision_tags', 'content_item_revision_media', 'content_item_revision_edges') THEN
        SELECT sealed_at IS NULL INTO is_unsealed FROM content_item_revisions
          WHERE item_id = COALESCE(to_jsonb(NEW)->>'source_item_id', to_jsonb(NEW)->>'item_id')::UUID
            AND revision = COALESCE((to_jsonb(NEW)->>'source_revision')::INT,
                                    (to_jsonb(NEW)->>'item_revision')::INT) FOR UPDATE;
    ELSIF TG_TABLE_NAME IN ('lesson_revision_objectives', 'lesson_revision_sections',
                            'lesson_revision_items', 'lesson_revision_prerequisites',
                            'lesson_revision_assessments', 'lesson_revision_assessment_questions') THEN
        SELECT sealed_at IS NULL INTO is_unsealed FROM lesson_revisions
          WHERE lesson_id = NEW.lesson_id AND revision = NEW.lesson_revision FOR UPDATE;
    ELSE
        SELECT sealed_at IS NULL INTO is_unsealed FROM path_revisions
          WHERE path_id = NEW.path_id AND revision = NEW.path_revision FOR UPDATE;
    END IF;
    IF is_unsealed IS DISTINCT FROM TRUE THEN
        RAISE EXCEPTION 'revision must be unsealed to add relationships' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER guard_revision BEFORE INSERT OR UPDATE OR DELETE ON lesson_revision_assessments
    FOR EACH ROW EXECUTE FUNCTION guard_revision_child();
CREATE TRIGGER guard_revision BEFORE INSERT OR UPDATE OR DELETE ON lesson_revision_assessment_questions
    FOR EACH ROW EXECUTE FUNCTION guard_revision_child();

CREATE OR REPLACE FUNCTION require_sealed_publication() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE is_sealed BOOLEAN;
BEGIN
    IF NEW.published_revision IS NULL OR
       (TG_OP = 'UPDATE' AND NEW.published_revision IS NOT DISTINCT FROM OLD.published_revision) THEN
        RETURN NEW;
    END IF;
    IF TG_OP = 'UPDATE' AND OLD.published_revision IS NOT NULL
       AND NEW.published_revision <= OLD.published_revision THEN
        RAISE EXCEPTION 'public revision pointers must advance' USING ERRCODE = '55000';
    END IF;
    IF TG_TABLE_NAME = 'learning_paths' THEN
        SELECT sealed_at IS NOT NULL INTO is_sealed FROM path_revisions
          WHERE path_id = NEW.id AND revision = NEW.published_revision;
    ELSIF TG_TABLE_NAME = 'lessons' THEN
        SELECT sealed_at IS NOT NULL INTO is_sealed FROM lesson_revisions
          WHERE lesson_id = NEW.id AND revision = NEW.published_revision;
    ELSIF TG_TABLE_NAME = 'content_items' THEN
        SELECT sealed_at IS NOT NULL INTO is_sealed FROM content_item_revisions
          WHERE item_id = NEW.id AND revision = NEW.published_revision;
    ELSIF TG_TABLE_NAME = 'questions' THEN
        SELECT sealed_at IS NOT NULL INTO is_sealed FROM question_revisions
          WHERE question_id = NEW.id AND revision = NEW.published_revision;
    ELSE
        SELECT sealed_at IS NOT NULL INTO is_sealed FROM media_asset_revisions
          WHERE media_id = NEW.id AND revision = NEW.published_revision;
    END IF;
    IF is_sealed IS DISTINCT FROM TRUE THEN
        RAISE EXCEPTION 'public pointer requires a sealed revision of the same subject'
          USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER sealed_public_pointer BEFORE INSERT OR UPDATE ON questions
    FOR EACH ROW EXECUTE FUNCTION require_sealed_publication();
