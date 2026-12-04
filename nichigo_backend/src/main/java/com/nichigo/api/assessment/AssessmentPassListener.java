package com.nichigo.api.assessment;

import com.nichigo.api.guest.GuestService;

import java.time.Instant;
import java.util.UUID;

/**
 * Hook for learner progress (JPN-040). Called inside the submission transaction when a submission passes,
 * exactly once per attempt; an exception rolls the submission back. No implementation exists yet.
 */
public interface AssessmentPassListener {
    record PassedAssessment(GuestService.Actor actor, UUID lessonId, UUID attemptId, Instant submittedAt) {}

    void onPassed(PassedAssessment event);
}
