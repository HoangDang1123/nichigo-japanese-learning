package com.nichigo.api.account;

import jakarta.mail.internet.MimeMessage;
import org.springframework.mail.javamail.JavaMailSenderImpl;
import org.springframework.mail.javamail.MimeMessageHelper;

import java.util.Properties;

/** Generic SMTP sender configured only by environment (MAIL_HOST, MAIL_PORT, MAIL_USERNAME, MAIL_PASSWORD, MAIL_FROM). */
public class SmtpMailSender implements MailSender {
    private final JavaMailSenderImpl sender = new JavaMailSenderImpl();
    private final String from;

    public SmtpMailSender(String host, int port, String username, String password, String from) {
        if (from == null || from.isBlank()) throw new IllegalStateException("MAIL_FROM is required when MAIL_HOST is set.");
        this.from = from;
        sender.setHost(host);
        sender.setPort(port);
        sender.setDefaultEncoding("UTF-8");
        boolean authenticate = username != null && !username.isBlank();
        if (authenticate) {
            sender.setUsername(username);
            sender.setPassword(password);
        }
        Properties props = sender.getJavaMailProperties();
        props.put("mail.smtp.auth", String.valueOf(authenticate));
        if (port == 465) props.put("mail.smtp.ssl.enable", "true");
        else props.put("mail.smtp.starttls.enable", "true");
        props.put("mail.smtp.connectiontimeout", "10000");
        props.put("mail.smtp.timeout", "10000");
        props.put("mail.smtp.writetimeout", "10000");
    }

    @Override
    public void send(MailMessage message) {
        try {
            MimeMessage mime = sender.createMimeMessage();
            MimeMessageHelper helper = new MimeMessageHelper(mime, true, "UTF-8");
            helper.setFrom(from);
            helper.setTo(message.to());
            helper.setSubject(message.subject());
            helper.setText(message.text(), message.html());
            sender.send(mime);
        } catch (jakarta.mail.MessagingException exception) {
            throw new IllegalStateException("Mail could not be built: " + exception.getMessage(), exception);
        }
    }
}
