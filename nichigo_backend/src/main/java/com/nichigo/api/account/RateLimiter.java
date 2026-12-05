package com.nichigo.api.account;

import java.time.Clock;
import java.time.Duration;
import java.util.ArrayDeque;
import java.util.Iterator;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * In-memory sliding-window limiter for a single backend instance (ADR-028, delegated). State is lost on
 * restart and not shared across instances; a shared store is needed before running more than one instance.
 */
public class RateLimiter {
    private static final int MAX_KEYS = 50_000;

    private final Clock clock;
    private final int limit;
    private final long windowMillis;
    private final Map<String, ArrayDeque<Long>> hits = new ConcurrentHashMap<>();

    public RateLimiter(Clock clock, int limit, Duration window) {
        this.clock = clock;
        this.limit = limit;
        this.windowMillis = window.toMillis();
    }

    /** Records an attempt and returns true when it is within the limit. Rejected attempts are not recorded. */
    public boolean tryAcquire(String key) {
        long now = clock.millis();
        if (hits.size() > MAX_KEYS) evict(now);
        ArrayDeque<Long> deque = hits.computeIfAbsent(key, k -> new ArrayDeque<>());
        synchronized (deque) {
            while (!deque.isEmpty() && now - deque.peekFirst() >= windowMillis) deque.pollFirst();
            if (deque.size() >= limit) return false;
            deque.addLast(now);
            return true;
        }
    }

    public long retryAfterSeconds() {
        return Math.max(1, windowMillis / 1000);
    }

    private void evict(long now) {
        Iterator<Map.Entry<String, ArrayDeque<Long>>> it = hits.entrySet().iterator();
        while (it.hasNext()) {
            ArrayDeque<Long> deque = it.next().getValue();
            synchronized (deque) {
                if (deque.isEmpty() || now - deque.peekLast() >= windowMillis) it.remove();
            }
        }
    }
}
