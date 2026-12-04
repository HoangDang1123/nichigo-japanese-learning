package com.nichigo.api.account;

import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

import static org.junit.jupiter.api.Assertions.*;

/** ADR-028 mail mode selection and the production guard (no database needed). */
class MailConfigTest {
    private final ApplicationContextRunner runner = new ApplicationContextRunner().withUserConfiguration(MailConfig.class);

    @Test void withoutHostTheLogSenderIsUsedOutsideProduction() {
        assertInstanceOf(LogMailSender.class, MailConfig.create("", 587, "", "", "", false, false));
        runner.run(context -> assertInstanceOf(LogMailSender.class, context.getBean(MailSender.class)));
    }

    @Test void withHostSmtpIsUsedAndNeedsFrom() {
        assertInstanceOf(SmtpMailSender.class, MailConfig.create("smtp.example.test", 587, "u", "p", "no-reply@example.test", true, false));
        assertThrows(IllegalStateException.class, () -> MailConfig.create("smtp.example.test", 587, "u", "p", "", false, false));
    }

    @Test void productionRefusesLogModeUnlessExplicitlyAllowed() {
        assertThrows(IllegalStateException.class, () -> MailConfig.create("", 587, "", "", "", true, false));
        assertInstanceOf(LogMailSender.class, MailConfig.create("", 587, "", "", "", true, true));
    }

    @Test void productionContextFailsToStartInLogModeAndStartsWhenAllowedOrConfigured() {
        runner.withInitializer(c -> c.getEnvironment().setActiveProfiles("prod"))
                .withPropertyValues("nichigo.app.base-url=https://nichigo.example.test")
                .run(context -> {
                    assertNotNull(context.getStartupFailure());
                    assertTrue(rootMessage(context.getStartupFailure()).contains("MAIL_HOST"));
                });
        runner.withInitializer(c -> c.getEnvironment().setActiveProfiles("prod"))
                .withPropertyValues("nichigo.app.base-url=https://nichigo.example.test",
                        "nichigo.mail.allow-log-in-production=true")
                .run(context -> assertInstanceOf(LogMailSender.class, context.getBean(MailSender.class)));
        runner.withInitializer(c -> c.getEnvironment().setActiveProfiles("prod"))
                .withPropertyValues("nichigo.app.base-url=https://nichigo.example.test",
                        "nichigo.mail.host=smtp.example.test", "nichigo.mail.from=no-reply@example.test")
                .run(context -> assertInstanceOf(SmtpMailSender.class, context.getBean(MailSender.class)));
    }

    @Test void productionRequiresAPublicBaseUrl() {
        runner.withInitializer(c -> c.getEnvironment().setActiveProfiles("production"))
                .withPropertyValues("nichigo.mail.allow-log-in-production=true")
                .run(context -> {
                    assertNotNull(context.getStartupFailure());
                    assertTrue(rootMessage(context.getStartupFailure()).contains("APP_BASE_URL"));
                });
    }

    private static String rootMessage(Throwable failure) {
        Throwable t = failure;
        while (t.getCause() != null) t = t.getCause();
        return String.valueOf(t.getMessage());
    }
}
