package com.nichigo.api.account;

/** Provider-neutral mail port (ADR-028). Implementations: {@link LogMailSender}, {@link SmtpMailSender}. */
public interface MailSender {
    /** Sends the message or throws; callers treat a failure as non-fatal. */
    void send(MailMessage message);
}
