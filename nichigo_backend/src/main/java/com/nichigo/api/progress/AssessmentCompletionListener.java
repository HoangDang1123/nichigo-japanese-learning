package com.nichigo.api.progress;

import com.nichigo.api.assessment.AssessmentPassListener;
import org.springframework.stereotype.Component;

/** Records Lesson completion in the submission transaction of the first passing attempt (ADR-030). */
@Component
class AssessmentCompletionListener implements AssessmentPassListener {
    private final ProgressService progress;

    AssessmentCompletionListener(ProgressService progress) { this.progress = progress; }

    @Override
    public void onPassed(PassedAssessment event) {
        progress.completeByAssessment(event.actor(), event.lessonId(), event.attemptId(), event.submittedAt());
    }
}
