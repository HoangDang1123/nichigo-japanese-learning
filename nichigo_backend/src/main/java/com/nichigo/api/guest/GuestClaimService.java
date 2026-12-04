package com.nichigo.api.guest;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.UUID;

/**
 * JPN-012: moves a valid, unclaimed Guest's learning data to a newly registered User (ADR-027; contract in
 * docs/implementation/JPN-012-guest-claim-contract.md, DELEGATED — PENDING PO REVIEW).
 *
 * <p>Runs only inside the registration transaction, so any failure here rolls the new account back.
 */
@Service
public class GuestClaimService {
    public record ClaimedGuestData(int bookmarks, int completedLessons, int attempts) {}

    private final JdbcTemplate jdbc;
    private final Clock clock;

    public GuestClaimService(JdbcTemplate jdbc, Clock clock) {
        this.jdbc = jdbc;
        this.clock = clock;
    }

    /**
     * Claims the Guest identified by {@code token} for {@code userId}. Returns {@code null} (nothing claimed)
     * when there is no credential, it is unknown or expired, or the Guest was already claimed.
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public ClaimedGuestData claim(String token, UUID userId) {
        if (token == null || token.isBlank()) return null;
        // NO KEY UPDATE serializes concurrent claims and Guest mutations (which lock FOR UPDATE) without
        // blocking the foreign-key share locks taken by in-flight Guest inserts; a concurrent claim that
        // waited re-evaluates "claimed_at IS NULL" after the first commits and finds nothing.
        var rows = jdbc.query("SELECT id, created_at, last_active_at FROM guest_identities "
                        + "WHERE credential_hash = ? AND claimed_at IS NULL FOR NO KEY UPDATE",
                (rs, n) -> new GuestService.Identity(rs.getObject(1, UUID.class), rs.getTimestamp(2).toInstant(),
                        rs.getTimestamp(3) == null ? null : rs.getTimestamp(3).toInstant()),
                GuestService.hash(token));
        Instant now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        if (rows.isEmpty() || !now.isBefore(rows.getFirst().expiresAt())) return null;
        UUID guestId = rows.getFirst().id();
        Timestamp at = Timestamp.from(now);

        // Mark first: the attempt guard only allows a transfer to the User recorded as the claimant.
        jdbc.update("UPDATE guest_identities SET claimed_at = ?, claimed_by_user_id = ? WHERE id = ?",
                at, userId, guestId);

        int attempts = moveAttempts(guestId, userId, at);
        int completedLessons = moveCompletions(guestId, userId);
        moveActivity(guestId, userId);
        int bookmarks = moveBookmarks(guestId, userId);
        // Lesson unlock history stays on the claimed Guest shell, linked to the User through claimed_by_user_id.
        return new ClaimedGuestData(bookmarks, completedLessons, attempts);
    }

    /** Submitted attempts keep their results; an unfinished one moves unless the User already has one. */
    private int moveAttempts(UUID guestId, UUID userId, Timestamp at) {
        jdbc.update("""
                UPDATE assessment_attempts g SET status = 'abandoned', ended_at = ?
                WHERE g.guest_id = ? AND g.status = 'in_progress'
                  AND EXISTS (SELECT 1 FROM assessment_attempts u
                              WHERE u.user_id = ? AND u.lesson_id = g.lesson_id AND u.status = 'in_progress')
                """, at, guestId, userId);
        Integer counted = jdbc.queryForObject("SELECT count(*) FROM assessment_attempts WHERE guest_id = ? "
                + "AND status IN ('submitted', 'in_progress')", Integer.class, guestId);
        jdbc.update("UPDATE assessment_attempts SET user_id = ?, guest_id = NULL WHERE guest_id = ?", userId, guestId);
        return counted == null ? 0 : counted;
    }

    /** The earliest completion per Lesson wins (with its source and attempt link). */
    private int moveCompletions(UUID guestId, UUID userId) {
        Integer lessons = jdbc.queryForObject("SELECT count(*) FROM lesson_completions WHERE guest_id = ?",
                Integer.class, guestId);
        jdbc.update("""
                UPDATE lesson_completions u
                SET completed_at = g.completed_at, source = g.source, assessment_attempt_id = g.assessment_attempt_id
                FROM lesson_completions g
                WHERE u.user_id = ? AND g.guest_id = ? AND g.lesson_id = u.lesson_id AND g.completed_at < u.completed_at
                """, userId, guestId);
        jdbc.update("""
                DELETE FROM lesson_completions g WHERE g.guest_id = ?
                  AND EXISTS (SELECT 1 FROM lesson_completions u WHERE u.user_id = ? AND u.lesson_id = g.lesson_id)
                """, guestId, userId);
        jdbc.update("UPDATE lesson_completions SET user_id = ?, guest_id = NULL WHERE guest_id = ?", userId, guestId);
        return lessons == null ? 0 : lessons;
    }

    /** The latest last-opened time per Lesson wins. */
    private void moveActivity(UUID guestId, UUID userId) {
        jdbc.update("""
                UPDATE lesson_activity u SET last_opened_at = g.last_opened_at
                FROM lesson_activity g
                WHERE u.user_id = ? AND g.guest_id = ? AND g.lesson_id = u.lesson_id AND g.last_opened_at > u.last_opened_at
                """, userId, guestId);
        jdbc.update("""
                DELETE FROM lesson_activity g WHERE g.guest_id = ?
                  AND EXISTS (SELECT 1 FROM lesson_activity u WHERE u.user_id = ? AND u.lesson_id = g.lesson_id)
                """, guestId, userId);
        jdbc.update("UPDATE lesson_activity SET user_id = ?, guest_id = NULL WHERE guest_id = ?", userId, guestId);
    }

    /** Union; the User has no limit and an Item already saved by the User keeps the User's row. */
    private int moveBookmarks(UUID guestId, UUID userId) {
        int added = jdbc.update("""
                INSERT INTO skill_bookmarks (user_id, item_id, created_at)
                SELECT ?, item_id, created_at FROM skill_bookmarks WHERE guest_id = ?
                ON CONFLICT DO NOTHING
                """, userId, guestId);
        jdbc.update("DELETE FROM skill_bookmarks WHERE guest_id = ?", guestId);
        return added;
    }
}
