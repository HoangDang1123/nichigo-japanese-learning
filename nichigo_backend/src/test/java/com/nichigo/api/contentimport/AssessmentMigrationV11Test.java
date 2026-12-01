package com.nichigo.api.contentimport;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

/** V11 (JPN-032 BE-1) on a populated V10 database. Creates and removes only its own PostgreSQL schema. */
class AssessmentMigrationV11Test {
    @Test void v10DataSurvivesV11AndAssessmentTablesEnforceTheSealingRules() throws Exception {
        String baseUrl = System.getenv("DB_URL");
        assertNotNull(baseUrl, "Use an isolated PostgreSQL test schema");
        assertTrue(baseUrl.matches("jdbc:postgresql://(?:localhost|127\\.0\\.0\\.1)(?::[0-9]+)?/[a-zA-Z0-9_]+\\?currentSchema=jpn021_[a-zA-Z0-9_]+"),
                "Refusing nonlocal or shared schema");
        String user = System.getenv("DB_USERNAME"), password = System.getenv("DB_PASSWORD");
        assertNotNull(user); assertNotNull(password);
        String schema = "jpn021_v11_" + UUID.randomUUID().toString().replace("-", "");
        String url = baseUrl.replaceAll("currentSchema=jpn021_[a-zA-Z0-9_]+$", "currentSchema=" + schema);
        try (Connection admin = DriverManager.getConnection(baseUrl, user, password)) {
            execute(admin, "CREATE SCHEMA " + schema);
            try {
                flyway(url, user, password, schema, "10").migrate();
                UUID rights = UUID.randomUUID(), item = UUID.randomUUID(), lesson = UUID.randomUUID(), section = UUID.randomUUID();
                try (Connection db = DriverManager.getConnection(url, user, password)) {
                    insertRights(db, rights, "cleared");
                    execute(db, "INSERT INTO content_items(id,stable_key,kind,payload,rights_id) VALUES('" + item + "','item-a','kana','{}'::jsonb,'" + rights + "')");
                    execute(db, "INSERT INTO content_item_revisions(item_id,revision,kind,payload,rights_id) VALUES('" + item + "',1,'kana','{}'::jsonb,'" + rights + "')");
                    execute(db, "UPDATE content_item_revisions SET sealed_at=now() WHERE item_id='" + item + "'");
                    execute(db, "UPDATE content_items SET published_revision=1 WHERE id='" + item + "'");
                    execute(db, "INSERT INTO lessons(id,stable_key,slug,title_vi,rights_id) VALUES('" + lesson + "','lesson-a','lesson-a','Lesson','" + rights + "')");
                    execute(db, "INSERT INTO lesson_sections(id,lesson_id,position,title_vi,stable_key) VALUES('" + section + "','" + lesson + "',1,'S','sec-a')");
                    insertLessonRevision(db, lesson, 1, rights, section, item);
                    execute(db, "UPDATE lesson_revisions SET sealed_at=now() WHERE lesson_id='" + lesson + "' AND revision=1");
                    execute(db, "UPDATE lessons SET published_revision=1 WHERE id='" + lesson + "'");
                    assertEquals(10, scalar(db, "SELECT count(*) FROM flyway_schema_history WHERE success"));
                }
                Flyway toV11 = flyway(url, user, password, schema, "11");
                toV11.migrate();
                toV11.validate();
                toV11.migrate();
                try (Connection db = DriverManager.getConnection(url, user, password)) {
                    assertEquals(11, scalar(db, "SELECT count(*) FROM flyway_schema_history WHERE success"));
                    // Existing published history is untouched and still public.
                    assertEquals(1, scalar(db, "SELECT published_revision FROM lessons WHERE id='" + lesson + "'"));
                    assertEquals(1, scalar(db, "SELECT count(*) FROM lesson_revision_items WHERE lesson_id='" + lesson + "' AND item_id='" + item + "'"));
                    assertEquals(1, scalar(db, "SELECT lesson_revision_public('" + lesson + "',1)::int"));
                    assertEquals(0, scalar(db, "SELECT lesson_assessment_available('" + lesson + "',1)::int"));
                    assertEquals(0, scalar(db, "SELECT count(*) FROM questions"));
                    // The old sealing rules still hold.
                    assertThrows(SQLException.class, () -> execute(db, "UPDATE lesson_revisions SET title_vi='x' WHERE lesson_id='" + lesson + "'"));
                    assertThrows(SQLException.class, () -> execute(db, "INSERT INTO lesson_revision_objectives(lesson_id,lesson_revision,position,kind,text_vi) VALUES('" + lesson + "',1,1,'knowledge','x')"));

                    // Question root and revision rules.
                    UUID q1 = UUID.randomUUID(), q2 = UUID.randomUUID(), q3 = UUID.randomUUID();
                    UUID unverified = UUID.randomUUID(), revokedLater = UUID.randomUUID();
                    insertRights(db, unverified, "unverified");
                    insertRights(db, revokedLater, "cleared");
                    assertThrows(SQLException.class, () -> execute(db, "INSERT INTO questions(id,stable_key,kind,payload,rights_id) VALUES('" + UUID.randomUUID() + "','bad','essay','{}'::jsonb,'" + rights + "')"));
                    assertThrows(SQLException.class, () -> execute(db, "INSERT INTO questions(id,stable_key,kind,payload,rights_id) VALUES('" + UUID.randomUUID() + "','bad','typed_answer','[]'::jsonb,'" + rights + "')"));
                    insertQuestion(db, q1, "q1", rights);
                    insertQuestion(db, q2, "q2", unverified);
                    insertQuestion(db, q3, "q3", revokedLater);
                    assertThrows(SQLException.class, () -> execute(db, "INSERT INTO questions(id,stable_key,kind,payload,rights_id) VALUES('" + UUID.randomUUID() + "','q1','typed_answer','{}'::jsonb,'" + rights + "')"));
                    assertThrows(SQLException.class, () -> execute(db, "INSERT INTO question_revisions(question_id,revision,kind,payload,rights_id,sealed_at) VALUES('" + q1 + "',1,'typed_answer','{}'::jsonb,'" + rights + "',now())"));
                    insertQuestionRevision(db, q1, 1, rights);
                    // A public pointer needs a sealed revision of the same Question.
                    assertThrows(SQLException.class, () -> execute(db, "UPDATE questions SET published_revision=1 WHERE id='" + q1 + "'"));
                    execute(db, "UPDATE question_revisions SET sealed_at=now() WHERE question_id='" + q1 + "' AND revision=1");
                    assertThrows(SQLException.class, () -> execute(db, "UPDATE questions SET published_revision=1 WHERE id='" + q2 + "'"));
                    execute(db, "UPDATE questions SET published_revision=1 WHERE id='" + q1 + "'");
                    assertThrows(SQLException.class, () -> execute(db, "UPDATE questions SET published_revision=2 WHERE id='" + q1 + "'"));
                    assertEquals(1, scalar(db, "SELECT question_revision_public('" + q1 + "',1)::int"));
                    assertEquals(0, scalar(db, "SELECT question_revision_public('" + q1 + "',2)::int"));
                    // Sealed revisions are immutable and cannot be removed.
                    assertThrows(SQLException.class, () -> execute(db, "UPDATE question_revisions SET payload='{\"x\":1}'::jsonb WHERE question_id='" + q1 + "'"));
                    assertThrows(SQLException.class, () -> execute(db, "DELETE FROM question_revisions WHERE question_id='" + q1 + "'"));
                    // Sealing needs cleared Rights.
                    insertQuestionRevision(db, q2, 1, unverified);
                    assertThrows(SQLException.class, () -> execute(db, "UPDATE question_revisions SET sealed_at=now() WHERE question_id='" + q2 + "'"));
                    // A withdrawn Question is not public.
                    execute(db, "UPDATE questions SET withdrawn_at=now() WHERE id='" + q1 + "'");
                    assertEquals(0, scalar(db, "SELECT question_revision_public('" + q1 + "',1)::int"));
                    execute(db, "UPDATE questions SET withdrawn_at=NULL WHERE id='" + q1 + "'");

                    // Editable assessment configuration.
                    assertThrows(SQLException.class, () -> execute(db, "INSERT INTO lesson_assessments(lesson_id,size,pass_percent) VALUES('" + lesson + "',5,79)"));
                    assertThrows(SQLException.class, () -> execute(db, "INSERT INTO lesson_assessments(lesson_id,size,pass_percent) VALUES('" + lesson + "',0,80)"));
                    execute(db, "INSERT INTO lesson_assessments(lesson_id,size,pass_percent) VALUES('" + lesson + "',5,80)");
                    execute(db, "INSERT INTO lesson_assessment_questions(lesson_id,position,question_id) VALUES('" + lesson + "',1,'" + q1 + "')");
                    assertThrows(SQLException.class, () -> execute(db, "INSERT INTO lesson_assessment_questions(lesson_id,position,question_id) VALUES('" + lesson + "',2,'" + q1 + "')"));
                    assertThrows(SQLException.class, () -> execute(db, "INSERT INTO lesson_assessment_questions(lesson_id,position,question_id) VALUES('" + lesson + "',0,'" + q2 + "')"));

                    // Lesson revision 2 pins an eligible Question and seals.
                    insertLessonRevision(db, lesson, 2, rights, section, item);
                    execute(db, "INSERT INTO lesson_revision_assessments(lesson_id,lesson_revision,size,pass_percent) VALUES('" + lesson + "',2,5,80)");
                    execute(db, "INSERT INTO lesson_revision_assessment_questions(lesson_id,lesson_revision,position,question_id,question_revision) VALUES('" + lesson + "',2,1,'" + q1 + "',1)");
                    assertThrows(SQLException.class, () -> execute(db, "INSERT INTO lesson_revision_assessment_questions(lesson_id,lesson_revision,position,question_id,question_revision) VALUES('" + lesson + "',2,2,'" + q1 + "',1)"));
                    assertThrows(SQLException.class, () -> execute(db, "INSERT INTO lesson_revision_assessment_questions(lesson_id,lesson_revision,position,question_id,question_revision) VALUES('" + lesson + "',2,2,'" + q2 + "',9)"));
                    assertThrows(SQLException.class, () -> execute(db, "INSERT INTO lesson_revision_assessments(lesson_id,lesson_revision,size,pass_percent) VALUES('" + lesson + "',2,5,70)"));
                    execute(db, "UPDATE lesson_revisions SET sealed_at=now() WHERE lesson_id='" + lesson + "' AND revision=2");
                    assertEquals(1, scalar(db, "SELECT lesson_assessment_available('" + lesson + "',2)::int"));
                    assertThrows(SQLException.class, () -> execute(db, "INSERT INTO lesson_revision_assessment_questions(lesson_id,lesson_revision,position,question_id,question_revision) VALUES('" + lesson + "',2,3,'" + q1 + "',1)"));
                    assertThrows(SQLException.class, () -> execute(db, "UPDATE lesson_revision_assessments SET size=1 WHERE lesson_id='" + lesson + "' AND lesson_revision=2"));
                    assertThrows(SQLException.class, () -> execute(db, "DELETE FROM lesson_revision_assessment_questions WHERE lesson_id='" + lesson + "' AND lesson_revision=2"));

                    // Lesson revision 3: an assessment with an empty bank cannot be sealed.
                    insertLessonRevision(db, lesson, 3, rights, section, item);
                    execute(db, "INSERT INTO lesson_revision_assessments(lesson_id,lesson_revision,size,pass_percent) VALUES('" + lesson + "',3,5,80)");
                    assertThrows(SQLException.class, () -> execute(db, "UPDATE lesson_revisions SET sealed_at=now() WHERE lesson_id='" + lesson + "' AND revision=3"));

                    // Lesson revision 4 pins a Question revision whose Rights were revoked: sealing fails.
                    insertQuestionRevision(db, q3, 1, revokedLater);
                    execute(db, "UPDATE question_revisions SET sealed_at=now() WHERE question_id='" + q3 + "'");
                    insertLessonRevision(db, lesson, 4, rights, section, item);
                    execute(db, "INSERT INTO lesson_revision_assessments(lesson_id,lesson_revision,size,pass_percent) VALUES('" + lesson + "',4,5,80)");
                    execute(db, "INSERT INTO lesson_revision_assessment_questions(lesson_id,lesson_revision,position,question_id,question_revision) VALUES('" + lesson + "',4,1,'" + q3 + "',1)");
                    execute(db, "UPDATE content_rights SET clearance_status='revoked' WHERE id='" + revokedLater + "'");
                    assertEquals(0, scalar(db, "SELECT question_revision_public('" + q3 + "',1)::int"));
                    assertThrows(SQLException.class, () -> execute(db, "UPDATE lesson_revisions SET sealed_at=now() WHERE lesson_id='" + lesson + "' AND revision=4"));

                    // Operator tables accept the new entity kind and still reject unknown ones.
                    execute(db, "INSERT INTO content_language_reviews(id,entity_kind,entity_id,edit_version,reviewer_id) VALUES('" + UUID.randomUUID() + "','question','" + q1 + "',1,'op')");
                    assertThrows(SQLException.class, () -> execute(db, "INSERT INTO content_language_reviews(id,entity_kind,entity_id,edit_version,reviewer_id) VALUES('" + UUID.randomUUID() + "','quiz','" + q1 + "',2,'op')"));
                    execute(db, "INSERT INTO content_editorial_ownership(entity_kind,entity_id,package_key,last_package_version,last_edit_version) VALUES('question','" + q1 + "','pkg','1.0.0',1)");
                    assertThrows(SQLException.class, () -> execute(db, "INSERT INTO content_editorial_ownership(entity_kind,entity_id,package_key,last_package_version,last_edit_version) VALUES('quiz','" + q2 + "','pkg','1.0.0',1)"));
                    execute(db, "INSERT INTO content_publication_audit(id,entity_kind,entity_id,revision,edit_version,operator_id,selected_pins) VALUES('" + UUID.randomUUID() + "','question','" + q1 + "',1,1,'op','{}'::jsonb)");
                    execute(db, "INSERT INTO content_language_reviews(id,entity_kind,entity_id,edit_version,reviewer_id) VALUES('" + UUID.randomUUID() + "','lesson','" + lesson + "',1,'op')");
                }
            } finally {
                execute(admin, "DROP SCHEMA " + schema + " CASCADE");
            }
        }
    }

    private void insertRights(Connection db, UUID id, String status) throws SQLException {
        execute(db, "INSERT INTO content_rights(id,origin_kind,source_label,attribution,permission_basis,clearance_status) VALUES('"
                + id + "','original','Source','Author','Original','" + status + "')");
    }

    private void insertQuestion(Connection db, UUID id, String key, UUID rights) throws SQLException {
        execute(db, "INSERT INTO questions(id,stable_key,kind,payload,rights_id) VALUES('" + id + "','" + key
                + "','typed_answer','{\"promptVi\":\"p\"}'::jsonb,'" + rights + "')");
    }

    private void insertQuestionRevision(Connection db, UUID question, int revision, UUID rights) throws SQLException {
        execute(db, "INSERT INTO question_revisions(question_id,revision,kind,payload,rights_id) VALUES('" + question + "',"
                + revision + ",'typed_answer','{\"promptVi\":\"p\"}'::jsonb,'" + rights + "')");
    }

    private void insertLessonRevision(Connection db, UUID lesson, int revision, UUID rights, UUID section, UUID item) throws SQLException {
        execute(db, "INSERT INTO lesson_revisions(lesson_id,revision,title_vi,rights_id) VALUES('" + lesson + "'," + revision + ",'Lesson','" + rights + "')");
        execute(db, "INSERT INTO lesson_revision_sections(lesson_id,lesson_revision,section_id,position,title_vi) VALUES('" + lesson + "'," + revision + ",'" + section + "',1,'S')");
        execute(db, "INSERT INTO lesson_revision_items(lesson_id,lesson_revision,section_id,position,item_id,item_revision) VALUES('" + lesson + "'," + revision + ",'" + section + "',1,'" + item + "',1)");
    }

    private Flyway flyway(String url, String user, String password, String schema, String target) {
        return Flyway.configure().dataSource(url, user, password).locations("classpath:db/migration")
                .defaultSchema(schema).schemas(schema).createSchemas(false).target(target).load();
    }

    private void execute(Connection db, String sql) throws SQLException {
        try (Statement statement = db.createStatement()) { statement.execute(sql); }
    }

    private int scalar(Connection db, String sql) throws SQLException {
        try (Statement statement = db.createStatement(); ResultSet rows = statement.executeQuery(sql)) {
            assertTrue(rows.next());
            return rows.getInt(1);
        }
    }
}
