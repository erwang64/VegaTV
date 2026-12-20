package com.vegatv;

import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

/** Associe un identifiant opaque aux codes Xtream, pour qu'ils n'apparaissent pas dans les URL. */
@Component
public class SessionStore {

    private static final Duration IDLE_TIMEOUT = Duration.ofHours(24);

    private record Session(XtreamAccount account, Instant lastUsed) {
    }

    private final Map<String, Session> sessions = new ConcurrentHashMap<>();

    public String create(XtreamAccount account) {
        Instant limit = Instant.now().minus(IDLE_TIMEOUT);
        sessions.values().removeIf(s -> s.lastUsed().isBefore(limit));
        String id = UUID.randomUUID().toString();
        sessions.put(id, new Session(account, Instant.now()));
        return id;
    }

    public XtreamAccount get(String id) {
        Session session = sessions.computeIfPresent(id, (k, s) -> new Session(s.account(), Instant.now()));
        if (session == null) {
            throw new ResponseStatusException(HttpStatus.GONE, "Session expirée");
        }
        return session.account();
    }
}
