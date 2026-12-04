package com.nichigo.api.account;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;

/** Chooses the mail sender from the environment: SMTP when MAIL_HOST is set, otherwise the log sender. */
@Configuration
public class MailConfig {
    @Bean
    MailSender mailSender(Environment environment,
                          @Value("${nichigo.mail.host:}") String host,
                          @Value("${nichigo.mail.port:587}") int port,
                          @Value("${nichigo.mail.username:}") String username,
                          @Value("${nichigo.mail.password:}") String password,
                          @Value("${nichigo.mail.from:}") String from,
                          @Value("${nichigo.mail.allow-log-in-production:false}") boolean allowLogInProduction,
                          @Value("${nichigo.app.base-url:http://localhost:3000}") String baseUrl) {
        boolean production = environment.acceptsProfiles(Profiles.of("prod", "production"));
        if (production && baseUrl.contains("localhost")) {
            throw new IllegalStateException("Production requires APP_BASE_URL (the public web app URL) so emailed "
                    + "links do not point at localhost.");
        }
        return create(host, port, username, password, from, production, allowLogInProduction);
    }

    static MailSender create(String host, int port, String username, String password, String from,
                             boolean production, boolean allowLogInProduction) {
        if (host != null && !host.isBlank()) {
            return new SmtpMailSender(host.trim(), port, username, password, from);
        }
        if (production && !allowLogInProduction) {
            throw new IllegalStateException("Production requires MAIL_HOST (SMTP); the log mail sender would put "
                    + "verification and reset links in the log. Set MAIL_ALLOW_LOG_IN_PRODUCTION=true only to "
                    + "knowingly run without real mail.");
        }
        return new LogMailSender();
    }
}
