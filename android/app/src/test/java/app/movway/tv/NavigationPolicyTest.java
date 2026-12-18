package app.movway.tv;

import static org.junit.Assert.assertEquals;

import app.movway.tv.NavigationPolicy.Decision;
import org.junit.Test;

public class NavigationPolicyTest {
    private static void assertDecision(Decision expected, String url) {
        assertEquals(url, expected, NavigationPolicy.decide(url));
    }

    @Test
    public void leavesTheAppsOwnPagesToCapacitor() {
        assertDecision(Decision.DEFER, "https://localhost/");
        assertDecision(Decision.DEFER, "https://localhost/#/watch/movie/603");
        assertDecision(Decision.DEFER, "https://LOCALHOST/index.html");
    }

    @Test
    public void leavesDataAndBlobUrlsToCapacitor() {
        assertDecision(Decision.DEFER, "data:text/plain,hello");
        assertDecision(Decision.DEFER, "blob:https://localhost/1234");
    }

    @Test
    public void blocksAdRedirectsAwayFromTheApp() {
        assertDecision(Decision.BLOCK, "https://ljline.com/iKKoC7sOfU4P3/151720");
        assertDecision(Decision.BLOCK, "https://www.youtube.com/watch?v=WpnNH9mm1WA");
        assertDecision(Decision.BLOCK, "http://shrimpysavings.com/us-go");
    }

    @Test
    public void blocksAppStoreAndIntentLinks() {
        assertDecision(Decision.BLOCK, "market://details?id=com.example.ad");
        assertDecision(Decision.BLOCK, "intent://scan/#Intent;scheme=zxing;package=com.example;end");
    }

    @Test
    public void blocksLookalikesOfTheAppsOrigin() {
        assertDecision(Decision.BLOCK, "http://localhost/");
        assertDecision(Decision.BLOCK, "https://localhost.evil.example/");
        assertDecision(Decision.BLOCK, "https://evil.example/?u=https://localhost/");
    }

    @Test
    public void blocksWhatItCannotRead() {
        assertDecision(Decision.BLOCK, "about:blank");
        assertDecision(Decision.BLOCK, "not a url");
        assertDecision(Decision.BLOCK, null);
    }
}
