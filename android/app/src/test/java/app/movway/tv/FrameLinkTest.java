package app.movway.tv;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;

public class FrameLinkTest {
    @Test
    public void findsTheSiteAnAddressIsOn() {
        assertEquals("https://a.b", FrameLink.originOf("https://a.b/embed/movie/1?x=https://c.d/"));
        assertEquals("https://a.b:8443", FrameLink.originOf("https://a.b:8443/x"));
        assertEquals("https://a.b", FrameLink.originOf("https://a.b"));
        assertEquals("https://a.b", FrameLink.originOf("https://a.b?movie=1"));
    }

    @Test
    public void onlyTheWebHasSites() {
        assertNull(FrameLink.originOf("file:///android_asset/x"));
        assertNull(FrameLink.originOf("javascript:alert(1)"));
        assertNull(FrameLink.originOf("https:///x"));
        assertNull(FrameLink.originOf(""));
    }

    /** On an old WebView both are written between script tags in Movway's own page. */
    @Test
    public void theScriptsCanBeWrittenIntoAPage() throws IOException {
        for (String name : new String[] {"player_bridge", "player_finder"}) {
            byte[] script = Files.readAllBytes(Paths.get("src/main/res/raw/" + name + ".js"));
            for (byte b : script) assertTrue(name, b > 0);
            assertFalse(name, new String(script, StandardCharsets.US_ASCII).toLowerCase().contains("</script"));
        }
    }
}
