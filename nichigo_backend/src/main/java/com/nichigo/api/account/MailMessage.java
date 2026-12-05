package com.nichigo.api.account;

/** A transactional email: plain text plus a simple HTML alternative, no tracking. */
public record MailMessage(String to, String subject, String text, String html) {
}
