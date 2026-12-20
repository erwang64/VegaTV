package com.vegatv;

import java.io.InputStream;
import java.net.http.HttpResponse;
import java.util.Map;
import java.util.Set;

import org.springframework.core.io.InputStreamResource;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/sessions")
public class ApiController {

    private static final Set<String> ACTIONS = Set.of(
            "get_live_categories", "get_vod_categories", "get_series_categories",
            "get_live_streams", "get_vod_streams", "get_series",
            "get_vod_info", "get_series_info");

    private final SessionStore sessions;
    private final Upstream upstream;

    public ApiController(SessionStore sessions, Upstream upstream) {
        this.sessions = sessions;
        this.upstream = upstream;
    }

    @PostMapping
    public Map<String, String> create(@RequestBody XtreamAccount account) {
        return Map.of("id", sessions.create(account));
    }

    /** Relais de player_api.php : le JSON est interprété côté client. */
    @GetMapping("/{id}/api")
    public ResponseEntity<InputStreamResource> api(
            @PathVariable String id,
            @RequestParam(required = false) String action,
            @RequestParam(name = "vod_id", required = false) Long vodId,
            @RequestParam(name = "series_id", required = false) Long seriesId) {
        XtreamAccount account = sessions.get(id);
        StringBuilder query = new StringBuilder();
        if (action != null) {
            if (!ACTIONS.contains(action)) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Action inconnue");
            }
            query.append("&action=").append(action);
        }
        if (vodId != null) {
            query.append("&vod_id=").append(vodId);
        }
        if (seriesId != null) {
            query.append("&series_id=").append(seriesId);
        }
        HttpResponse<InputStream> response = upstream.get(account.api(query.toString()), null);
        return ResponseEntity.status(response.statusCode())
                .contentType(MediaType.APPLICATION_JSON)
                .body(new InputStreamResource(response.body()));
    }

    @ExceptionHandler(IllegalArgumentException.class)
    ResponseEntity<Void> badRequest() {
        return ResponseEntity.badRequest().build();
    }
}
