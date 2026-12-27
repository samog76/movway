package app.movway.tv;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.Arrays;
import java.util.Collections;

public class FrameLinkTest {
    private static final String[] NONE = {"WEB_MESSAGE_LISTENER", "PROXY_OVERRIDE"};

    @Test
    public void aNewWebViewWorksEveryFrame() {
        assertEquals(Collections.singletonList(FrameLink.Way.EVERY_FRAME),
                FrameLink.ways(true, true, new String[] {"DOCUMENT_START_SCRIPT:1"}));
    }

    @Test
    public void soDoesOneThatCallsItSomethingElse() {
        for (String name : new String[] {"DOCUMENT_START_SCRIPT", "DOCUMENT_START_SCRIPT:1:dev"}) {
            assertEquals(name, Arrays.asList(FrameLink.Way.EVERY_FRAME, FrameLink.Way.LOCAL_PAGE, FrameLink.Way.SAME_ADDRESS),
                    FrameLink.ways(true, false, new String[] {"WEB_MESSAGE_LISTENER", name, name}));
        }
    }

    @Test
    public void theOldestAreWorkedFromThePageAround() {
        assertEquals(Arrays.asList(FrameLink.Way.LOCAL_PAGE, FrameLink.Way.SAME_ADDRESS), FrameLink.ways(true, false, NONE));
        assertEquals(Arrays.asList(FrameLink.Way.LOCAL_PAGE, FrameLink.Way.SAME_ADDRESS),
                FrameLink.ways(false, false, new String[] {"DOCUMENT_START_SCRIPT"}));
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
