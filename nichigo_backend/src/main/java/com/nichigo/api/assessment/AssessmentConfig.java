package com.nichigo.api.assessment;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.security.SecureRandom;
import java.util.random.RandomGenerator;

@Configuration
public class AssessmentConfig {
    /** Source of question selection and shuffling; tests replace it with a seeded generator. */
    @Bean
    RandomGenerator assessmentRandom() { return new SecureRandom(); }

    @Bean
    AssessmentGrader assessmentGrader(tools.jackson.databind.ObjectMapper json) { return new AssessmentGrader(json); }
}
