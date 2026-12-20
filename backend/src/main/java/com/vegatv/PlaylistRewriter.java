package com.vegatv;

import java.net.URI;
import java.util.function.Function;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

/** Remplace chaque adresse d'une playlist HLS (segments, variantes, clés) par celle du relais. */
final class PlaylistRewriter {

    private static final Pattern URI_ATTRIBUTE = Pattern.compile("URI=\"([^\"]+)\"");

    private PlaylistRewriter() {
    }

    static String rewrite(String playlist, URI base, Function<String, String> proxied) {
        return playlist.lines().map(line -> {
            if (line.isBlank()) {
                return line;
            }
            if (!line.startsWith("#")) {
                return proxied.apply(base.resolve(line.trim()).toString());
            }
            return URI_ATTRIBUTE.matcher(line).replaceAll(match -> Matcher.quoteReplacement(
                    "URI=\"" + proxied.apply(base.resolve(match.group(1)).toString()) + "\""));
        }).collect(Collectors.joining("\n", "", "\n"));
    }
}
