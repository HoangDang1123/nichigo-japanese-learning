package com.nichigo.api.account;

import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/**
 * Sends mail without ever failing the caller. By default the send runs on a small background pool so a slow
 * provider neither delays the response (which would also leak whether an account exists on password-reset
 * requests) nor ties up a request thread. A failure is logged without the message body or token.
 */
@Component
class MailDispatcher {
    private static final Logger log = LoggerFactory.getLogger(MailDispatcher.class);

    private final MailSender sender;
    private final ExecutorService executor;

    MailDispatcher(MailSender sender, @Value("${nichigo.mail.async:true}") boolean async) {
        this.sender = sender;
        this.executor = async
                ? new ThreadPoolExecutor(1, 2, 30, TimeUnit.SECONDS, new ArrayBlockingQueue<>(200), runnable -> {
                    Thread thread = new Thread(runnable, "account-mail");
                    thread.setDaemon(true);
                    return thread;
                })
                : null;
    }

    void dispatch(String purpose, MailMessage message) {
        if (executor == null) {
            deliver(purpose, message);
            return;
        }
        try {
            executor.execute(() -> deliver(purpose, message));
        } catch (RejectedExecutionException exception) {
            log.warn("Mail queue full; {} mail dropped", purpose);
        }
    }

    private void deliver(String purpose, MailMessage message) {
        try {
            sender.send(message);
        } catch (RuntimeException exception) {
            log.warn("Sending {} mail failed: {}", purpose, exception.getClass().getSimpleName());
        }
    }

    @PreDestroy
    void shutdown() {
        if (executor != null) executor.shutdown();
    }
}
