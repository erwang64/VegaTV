package com.vegatv;

import java.net.URI;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;

/** Identifiants d'un serveur Xtream, gardés en mémoire côté serveur. */
public record XtreamAccount(String server, String username, String password) {

    public XtreamAccount {
        if (server == null || username == null || password == null || username.isBlank() || password.isBlank()) {
            throw new IllegalArgumentException("Identifiants incomplets");
        }
        URI uri = URI.create(server);
        if (uri.getHost() == null || !("http".equalsIgnoreCase(uri.getScheme()) || "https".equalsIgnoreCase(uri.getScheme()))) {
            throw new IllegalArgumentException("Adresse du serveur invalide");
        }
        server = server.replaceAll("/+$", "");
    }

    URI api(String query) {
        String auth = "username=" + encode(username) + "&password=" + encode(password);
        return URI.create(server + "/player_api.php?" + auth + query);
    }

    URI stream(String kind, String file) {
        return URI.create(server + "/" + kind + "/" + encode(username) + "/" + encode(password) + "/" + file);
    }

    static String encode(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8).replace("+", "%20");
    }

    @Override
    public String toString() {
        return "XtreamAccount[" + server + "]";
    }
}
