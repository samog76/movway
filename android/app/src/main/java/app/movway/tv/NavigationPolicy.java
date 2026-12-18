package app.movway.tv;

import java.net.URI;
import java.util.Locale;

/**
 * Which navigations of the app's own page Movway refuses.
 *
 * The app is served from https://localhost and links nowhere else: the updater
 * downloads and installs through Android directly, and every player lives in
 * an iframe, which this never sees. So a request to take the whole page
 * somewhere else comes from an embedded player's ad script, by top-level
 * redirect or by a pop-up the WebView turns into a redirect. Left alone,
 * Capacitor hands such an address to Android, which opens a browser over the
 * app or, for intent: and market: links, the Play Store.
 *
 * Plain Java, free of Android types, so it can be unit-tested on the JVM.
 */
final class NavigationPolicy {
    static final String APP_HOST = "localhost";

    private NavigationPolicy() {}

    enum Decision {
        /** The app's own pages, and data:/blob: URLs: Capacitor's default handling. */
        DEFER,
        /** Anything else: cancelled, and nothing is launched. */
        BLOCK,
    }

    static Decision decide(String url) {
        if (url == null) return Decision.BLOCK;
        URI uri;
        try {
            uri = new URI(url.trim());
        } catch (Exception e) {
            return Decision.BLOCK;
        }
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        if (scheme.equals("data") || scheme.equals("blob")) return Decision.DEFER;
        String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase(Locale.ROOT);
        if (scheme.equals("https") && host.equals(APP_HOST)) return Decision.DEFER;
        return Decision.BLOCK;
    }
}
