package com.nichigo.api.contentimport;

import java.util.Map;
import java.util.Set;

/** Read-only lookups of current editorial identities and live rights state. */
public interface ContentReferenceResolver {
    Snapshot resolve(Request request);

    record Request(Set<String> itemKeys, Set<String> lessonKeys,
                   Set<String> mediaKeys, Set<String> rightsKeys, Set<String> questionKeys) {
        public Request(Set<String> itemKeys, Set<String> lessonKeys, Set<String> mediaKeys, Set<String> rightsKeys) {
            this(itemKeys, lessonKeys, mediaKeys, rightsKeys, Set.of());
        }
    }

    record Snapshot(Map<String, String> itemKinds, Set<String> lessonKeys,
                    Map<String, String> mediaKinds, Map<String, String> rightsStatuses,
                    Map<String, Set<String>> lessonPrerequisites, Map<String, String> questionKinds) {
        public Snapshot(Map<String, String> itemKinds, Set<String> lessonKeys, Map<String, String> mediaKinds,
                        Map<String, String> rightsStatuses, Map<String, Set<String>> lessonPrerequisites) {
            this(itemKinds, lessonKeys, mediaKinds, rightsStatuses, lessonPrerequisites, Map.of());
        }

        public static Snapshot empty() {
            return new Snapshot(Map.of(), Set.of(), Map.of(), Map.of(), Map.of(), Map.of());
        }
    }
}
