package com.vegatv;

import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;

import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody;

@RestController
@RequestMapping("/api/sessions/{id}")
public class StreamController {

    private static final Set<String> KINDS = Set.of("live", "movie", "series");
    private static final Pattern FILE = Pattern.compile("\\d+\\.[a-z0-9]{2,5}");
    private static final List<String> FORWARDED = List.of(
            HttpHeaders.CONTENT_TYPE, HttpHeaders.CONTENT_LENGTH,
            HttpHeaders.CONTENT_RANGE, HttpHeaders.ACCEPT_RANGES);

    private final SessionStore sessions;
    private final Upstream upstream;
    private final UrlSigner signer;

    public StreamController(SessionStore sessions, Upstream upstream, UrlSigner signer) {
        this.sessions = sessions;
        this.upstream = upstream;
        this.signer = signer;
    }

    @GetMapping("/stream/{kind}/{file}")
    public ResponseEntity<StreamingResponseBody> stream(
            @PathVariable String id, @PathVariable String kind, @PathVariable String file,
            @RequestHeader(name = HttpHeaders.RANGE, required = false) String range) {
        XtreamAccount account = sessions.get(id);
        if (!KINDS.contains(kind) || !FILE.matcher(file).matches()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        }
        return relay(id, account.stream(kind, file), range);
    }

    /** Segments et sous-playlists référencés par une playlist déjà relayée. */
    @GetMapping("/hls")
    public ResponseEntity<StreamingResponseBody> hls(
            @PathVariable String id, @RequestParam("u") String encoded, @RequestParam("s") String signature,
            @RequestHeader(name = HttpHeaders.RANGE, required = false) String range) {
        sessions.get(id);
        String url = new String(Base64.getUrlDecoder().decode(encoded), StandardCharsets.UTF_8);
        if (!signer.verify(id, url, signature)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        }
        return relay(id, URI.create(url), range);
    }

    private ResponseEntity<StreamingResponseBody> relay(String session, URI uri, String range) {
        HttpResponse<InputStream> response = upstream.get(uri, range);
        String type = response.headers().firstValue(HttpHeaders.CONTENT_TYPE).orElse("").toLowerCase();
        boolean playlist = response.statusCode() == 200
                && (type.contains("mpegurl") || response.uri().getPath().endsWith(".m3u8"));
        if (playlist) {
            return playlist(session, response);
        }

        HttpHeaders headers = new HttpHeaders();
        FORWARDED.forEach(name -> response.headers().firstValue(name).ifPresent(value -> headers.set(name, value)));
        StreamingResponseBody body = out -> {
            try (InputStream in = response.body()) {
                in.transferTo(out);
            }
        };
        return ResponseEntity.status(response.statusCode()).headers(headers).body(body);
    }

    private ResponseEntity<StreamingResponseBody> playlist(String session, HttpResponse<InputStream> response) {
        String text;
        try (InputStream in = response.body()) {
            text = new String(in.readNBytes(5_000_000), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Playlist illisible");
        }
        // response.uri() est l'adresse finale, après redirections.
        byte[] rewritten = PlaylistRewriter.rewrite(text, response.uri(), url -> "/api/sessions/" + session
                + "/hls?u=" + Base64.getUrlEncoder().withoutPadding().encodeToString(url.getBytes(StandardCharsets.UTF_8))
                + "&s=" + signer.sign(session, url)).getBytes(StandardCharsets.UTF_8);
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_TYPE, "application/vnd.apple.mpegurl")
                .header(HttpHeaders.CACHE_CONTROL, "no-store")
                .body(out -> out.write(rewritten));
    }
}
