package com.vegatv;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.http.HttpResponse;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody;

/**
 * Convertit le son (Dolby AC3 / EAC3) en AAC avec FFmpeg, sans toucher à l'image.
 * Le flux est envoyé à FFmpeg par son entrée standard : le mot de passe n'apparaît pas dans sa ligne de commande.
 */
@RestController
@RequestMapping("/api")
public class TranscodeController {

    private static final Set<String> KINDS = Set.of("live", "movie", "series");
    // Seuls les conteneurs lisibles en continu (un MP4 peut avoir son index à la fin).
    private static final Pattern FILE = Pattern.compile("\\d+\\.(ts|mkv)");

    private final SessionStore sessions;
    private final Upstream upstream;
    private final String ffmpeg;
    private volatile boolean available;

    public TranscodeController(SessionStore sessions, Upstream upstream, @Value("${vegatv.ffmpeg:ffmpeg}") String ffmpeg) {
        this.sessions = sessions;
        this.upstream = upstream;
        this.ffmpeg = ffmpeg;
    }

    @GetMapping("/capabilities")
    public Map<String, Boolean> capabilities() {
        return Map.of("ffmpeg", ffmpegAvailable());
    }

    private boolean ffmpegAvailable() {
        if (!available) {
            try {
                Process process = new ProcessBuilder(ffmpeg, "-version")
                        .redirectOutput(ProcessBuilder.Redirect.DISCARD)
                        .redirectError(ProcessBuilder.Redirect.DISCARD)
                        .start();
                available = process.waitFor(5, TimeUnit.SECONDS) && process.exitValue() == 0;
                process.destroy();
            } catch (IOException e) {
                available = false;
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        }
        return available;
    }

    @GetMapping("/sessions/{id}/audio/{kind}/{file}")
    public ResponseEntity<StreamingResponseBody> audio(
            @PathVariable String id, @PathVariable String kind, @PathVariable String file) {
        XtreamAccount account = sessions.get(id);
        if (!KINDS.contains(kind) || !FILE.matcher(file).matches()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        }
        if (!ffmpegAvailable()) {
            throw new ResponseStatusException(HttpStatus.NOT_IMPLEMENTED, "FFmpeg absent");
        }
        HttpResponse<InputStream> response = upstream.get(account.stream(kind, file), null);
        if (response.statusCode() != 200) {
            close(response.body());
            return ResponseEntity.status(response.statusCode()).build();
        }
        boolean live = kind.equals("live");
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_TYPE, "video/mp2t")
                .body(out -> convert(response.body(), out, live));
    }

    private void convert(InputStream source, OutputStream out, boolean live) throws IOException {
        List<String> command = new ArrayList<>(List.of(ffmpeg, "-hide_banner", "-loglevel", "error"));
        if (!live) {
            // Un film arriverait bien plus vite que la lecture et saturerait le navigateur.
            command.addAll(List.of("-readrate", "1.5"));
        }
        command.addAll(List.of("-i", "pipe:0", "-map", "0:v:0?", "-map", "0:a:0?",
                "-c:v", "copy", "-c:a", "aac", "-ac", "2", "-b:a", "192k", "-f", "mpegts", "pipe:1"));
        Process process = new ProcessBuilder(command).redirectError(ProcessBuilder.Redirect.DISCARD).start();
        Thread feeder = Thread.ofVirtual().start(() -> {
            try (InputStream in = source; OutputStream stdin = process.getOutputStream()) {
                in.transferTo(stdin);
            } catch (IOException e) {
                // Flux coupé ou FFmpeg arrêté : la sortie se terminera d'elle-même.
            }
        });
        try (InputStream converted = process.getInputStream()) {
            byte[] buffer = new byte[64 * 1024];
            for (int read; (read = converted.read(buffer)) != -1;) {
                out.write(buffer, 0, read);
                out.flush();
            }
        } finally {
            // Libère la connexion du fournisseur dès que le lecteur est fermé.
            process.destroyForcibly();
            close(source);
            feeder.interrupt();
        }
    }

    private static void close(InputStream stream) {
        try {
            stream.close();
        } catch (IOException e) {
            // Rien à faire.
        }
    }
}
