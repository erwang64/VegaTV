package com.vegatv;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.net.URI;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest
@AutoConfigureMockMvc
class RelayTests {

    @Autowired
    MockMvc mvc;

    @Autowired
    SessionStore sessions;

    @Test
    void rewritesSegmentsAndKeys() {
        String result = PlaylistRewriter.rewrite(
                "#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI=\"k.key\"\nseg1.ts\n/abs/seg2.ts\n",
                URI.create("http://cdn.test/live/x/index.m3u8"), url -> "P(" + url + ")");
        assertEquals("#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI=\"P(http://cdn.test/live/x/k.key)\"\n"
                + "P(http://cdn.test/live/x/seg1.ts)\nP(http://cdn.test/abs/seg2.ts)\n", result);
    }

    @Test
    void signatureIsBoundToSessionAndUrl() {
        UrlSigner signer = new UrlSigner();
        String signature = signer.sign("a", "http://x/1.ts");
        assertTrue(signer.verify("a", "http://x/1.ts", signature));
        assertFalse(signer.verify("b", "http://x/1.ts", signature));
        assertFalse(signer.verify("a", "http://x/2.ts", signature));
    }

    @Test
    void rejectsBadRequests() throws Exception {
        String id = sessions.create(new XtreamAccount("http://iptv.invalid", "u", "p"));
        mvc.perform(get("/api/sessions/nope/api")).andExpect(status().isGone());
        mvc.perform(get("/api/sessions/" + id + "/api?action=delete_all")).andExpect(status().isBadRequest());
        mvc.perform(get("/api/sessions/" + id + "/hls?u=aHR0cDovL3g&s=faux")).andExpect(status().isForbidden());
        mvc.perform(get("/api/sessions/" + id + "/stream/admin/1.ts")).andExpect(status().isNotFound());
        mvc.perform(post("/api/sessions").contentType(MediaType.APPLICATION_JSON)
                .content("{\"server\":\"file:///etc\",\"username\":\"u\",\"password\":\"p\"}"))
                .andExpect(status().isBadRequest());
    }
}
