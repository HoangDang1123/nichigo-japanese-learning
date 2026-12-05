package com.nichigo.api.account;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Development and test sender: writes the whole message, including the link, to the application log.
 * This is the only place a token may appear in a log; the production profile refuses to start with it
 * unless explicitly allowed (see {@link MailConfig}).
 */
public class LogMailSender implements MailSender {
    private static final Logger log = LoggerFactory.getLogger(LogMailSender.class);

    @Override
    public void send(MailMessage message) {
        log.info("[mail:log] To: {} | Subject: {}\n{}", message.to(), message.subject(), message.text());
    }
}
