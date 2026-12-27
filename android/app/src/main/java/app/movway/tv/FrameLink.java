package app.movway.tv;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import androidx.annotation.Nullable;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.Set;
import java.util.UUID;

/**
 * Connects Movway's script (player_bridge.js) to every frame of a source's
 * page, and carries messages between it and the app.
 *
 * WebView 101 and later put a script in every frame themselves. Televisions
 * often have an older one: it came with the set and nothing has updated it
 * since. There the script stays in Movway's own page, the one around the
 * source, and works the frames inside from there (player_finder.js). A browser
 * allows that when the two pages have the same address, so Movway's page is
 * given the source's. For a source that nests other sites' pages in its own,
 * there is a setting that lets an app's local page reach into anything it
 * frames.
 *
 * Either way the source's pages come from its server to the WebView untouched.
 * Fetching them here, to write the script in, looks like a robot at the door:
 * VidSrc answers it with a check no viewer can pass.
 */
abstract class FrameLink {
    interface Listener {
        /** `frame` stands for the frame that spoke; hand it to {@link #send} to answer. */
        void onFrame(Object frame, String text);
    }

    private static final String TAG = "MovwayPlayer";
    /** The channel's name in a page's window. */
    private static final String NAME = "MovwayTv";
    /** The app's own origin, which is what the sources see themselves framed by. */
    static final String HOME = "https://localhost/";
    private static final String LOCAL = "file:///android_asset/";

    abstract void send(Object frame, String text);

    /** The address Movway's page around the source has to have. `wide` reaches past the source's own site. */
    String home(String sourceUrl, boolean wide) {
        return HOME;
    }

    /** Whether a source that has not answered might, if it were approached the wider way. */
    boolean canGoWider() {
        return false;
    }

    /** What that page has to run. */
    String homeScript() {
        return "";
    }

    static FrameLink attach(WebView view, Listener listener) {
        return isModern() ? new Modern(view, listener) : new Old(view, listener);
    }

    /** Whether this WebView adds scripts to frames by itself. */
    static boolean isModern() {
        return WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
                && WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER);
    }

    // ── WebView 101 and later ────────────────────────────────────────────────

    private static final class Modern extends FrameLink {
        private static final Set<String> ANYWHERE = Collections.singleton("*");

        Modern(WebView view, Listener listener) {
            WebViewCompat.addWebMessageListener(view, NAME, ANYWHERE, (v, message, origin, mainFrame, reply) -> {
                String text = message.getData();
                if (text != null) listener.onFrame(reply, text);
            });
            String script = "(function(){" + script(view.getContext(), R.raw.player_bridge) + "\n})()";
            WebViewCompat.addDocumentStartJavaScript(view, script, ANYWHERE);
        }

        @Override
        void send(Object frame, String text) {
            ((JavaScriptReplyProxy) frame).postMessage(text);
        }
    }

    // ── Everything before it ─────────────────────────────────────────────────

    private static final class Old extends FrameLink {
        private final WebView view;
        private final Listener listener;
        private final Handler main = new Handler(Looper.getMainLooper());
        /** Android puts the channel in the source's window too; only Movway's page knows what to say into it. */
        private final String key = UUID.randomUUID().toString();
        private boolean wide;

        Old(WebView view, Listener listener) {
            this.view = view;
            this.listener = listener;
            Log.i(TAG, "An older WebView: working the source from the page around it");
            view.addJavascriptInterface(new Door(), NAME);
        }

        @Override
        String home(String sourceUrl, boolean wide) {
            String origin = wide ? null : originOf(sourceUrl);
            this.wide = origin == null;
            view.getSettings().setAllowUniversalAccessFromFileURLs(this.wide);
            return this.wide ? LOCAL : origin + "/";
        }

        @Override
        boolean canGoWider() {
            return !wide;
        }

        @Override
        String homeScript() {
            Context context = view.getContext();
            return script(context, R.raw.player_bridge) + "\n" + script(context, R.raw.player_finder).replace("%KEY%", key);
        }

        @Override
        void send(Object frame, String text) {
            view.evaluateJavascript("movwayObey(" + frame + "," + JSONObject.quote(text) + ")", null);
        }

        private final class Door {
            @JavascriptInterface
            public void say(String key, int frame, String text) {
                if (Old.this.key.equals(key) && text != null) main.post(() -> listener.onFrame(frame, text));
            }
        }
    }

    /** "https://player.example" for any address there, or null for one that is not on the web. */
    @Nullable
    static String originOf(String url) {
        int end = url.length();
        for (int i = url.indexOf("//") + 2; i < url.length(); i++) {
            if ("/?#".indexOf(url.charAt(i)) >= 0) {
                end = i;
                break;
            }
        }
        try {
            URI at = URI.create(url.substring(0, end));
            boolean web = "https".equalsIgnoreCase(at.getScheme()) || "http".equalsIgnoreCase(at.getScheme());
            return web && at.getHost() != null ? url.substring(0, end) : null;
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    /** A script as it is packed in the APK. */
    private static String script(Context context, int resource) {
        try (InputStream in = context.getResources().openRawResource(resource);
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096];
            int read;
            while ((read = in.read(buffer)) != -1) out.write(buffer, 0, read);
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new IllegalStateException(e); // it is inside the APK
        }
    }
}
