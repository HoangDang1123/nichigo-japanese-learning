package com.nichigo.api.account;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

/** V15 (ADR-028) on a populated V14 database. Creates and removes only its own PostgreSQL schema. */
class AccountMigrationV15Test {
    @Test void existingUsersStayUnverifiedAndTokensEnforceTheirConstraints() throws Exception {
        String baseUrl = System.getenv("DB_URL");
        assertNotNull(baseUrl, "Use an isolated PostgreSQL test schema");
        assertTrue(baseUrl.matches("jdbc:postgresql://(?:localhost|127\\.0\\.0\\.1)(?::[0-9]+)?/[a-zA-Z0-9_]+\\?currentSchema=jpn021_[a-zA-Z0-9_]+"),
                "Refusing nonlocal or shared schema");
        String user = System.getenv("DB_USERNAME"), password = System.getenv("DB_PASSWORD");
        assertNotNull(user);
        assertNotNull(password);
        String schema = "jpn021_v15_" + UUID.randomUUID().toString().replace("-", "");
        String url = baseUrl.replaceAll("currentSchema=jpn021_[a-zA-Z0-9_]+$", "currentSchema=" + schema);
        try (Connection admin = DriverManager.getConnection(baseUrl, user, password)) {
            execute(admin, "CREATE SCHEMA " + schema);
            try {
                flyway(url, user, password, schema, "14").migrate();
                UUID userId = UUID.randomUUID();
                try (Connection db = DriverManager.getConnection(url, user, password)) {
                    execute(db, "INSERT INTO users(id,email,password_hash) VALUES('" + userId + "','old@example.test','x')");
                }
                Flyway toV15 = flyway(url, user, password, schema, "15");
                toV15.migrate();
                toV15.validate();
                toV15.migrate();
                try (Connection db = DriverManager.getConnection(url, user, password)) {
                    assertEquals(15, scalar(db, "SELECT count(*) FROM flyway_schema_history WHERE success"));
                    assertEquals(1, scalar(db, "SELECT count(*) FROM users WHERE id='" + userId + "' AND email_verified_at IS NULL"));
                    String hash = "a".repeat(64);
                    execute(db, "INSERT INTO account_tokens(id,user_id,purpose,token_hash,expires_at) VALUES('" + UUID.randomUUID()
                            + "','" + userId + "','password_reset','" + hash + "',now()+interval '1 hour')");
                    assertThrows(SQLException.class, () -> execute(db, "INSERT INTO account_tokens(id,user_id,purpose,token_hash,expires_at) VALUES('"
                            + UUID.randomUUID() + "','" + userId + "','password_reset','" + hash + "',now()+interval '1 hour')"));
                    assertThrows(SQLException.class, () -> execute(db, "INSERT INTO account_tokens(id,user_id,purpose,token_hash,expires_at) VALUES('"
                            + UUID.randomUUID() + "','" + userId + "','bogus','" + "b".repeat(64) + "',now()+interval '1 hour')"));
                    execute(db, "DELETE FROM users WHERE id='" + userId + "'");
                    assertEquals(0, scalar(db, "SELECT count(*) FROM account_tokens"));
                }
            } finally {
                execute(admin, "DROP SCHEMA IF EXISTS " + schema + " CASCADE");
            }
        }
    }

    private Flyway flyway(String url, String user, String password, String schema, String target) {
        return Flyway.configure().dataSource(url, user, password).locations("classpath:db/migration")
                .defaultSchema(schema).schemas(schema).createSchemas(false).target(target).load();
    }

    private void execute(Connection db, String sql) throws SQLException {
        try (Statement statement = db.createStatement()) { statement.execute(sql); }
    }

    private int scalar(Connection db, String sql) throws SQLException {
        try (Statement statement = db.createStatement(); ResultSet rs = statement.executeQuery(sql)) {
            assertTrue(rs.next());
            return rs.getInt(1);
        }
    }
}
