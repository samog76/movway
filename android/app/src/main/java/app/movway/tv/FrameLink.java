package app.movway.tv;

import android.annotation.SuppressLint;
import android.content.Context;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import androidx.webkit.internal.WebViewGlueCommunicator;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Set;
import java.util.UUID;

/**
 * Connects Movway's script (player_bridge.js) to every frame of a source's
 * page, and carries messages between it and the app.
 *
 * WebViews can put a script in every frame themselves, and that is the best
 * way: it works whatever the source does with its frames. Televisions often
 * have a WebView from before that, the one that came with the set. There the
 * script stays in Movway's own page, the one around the source, and works the
 * frames inside from there (player_finder.js), as far as a browser allows.
 * {@link Way} has the two ways of being allowed; neither suits every source.
 *
 * However it is done, the source's pages come from its server to the WebView
 * untouched. Fetching them here, to write the script in, looks like a robot at
 * the door: VidSrc answers it with a check no viewer can pass.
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
    private static final Set<String> ANYWHERE = Collections.singleton("*");
    private static final String EVERY_FRAME_FEATURE = "DOCUMENT_START_SCRIPT";

    enum Way {
        /** The WebView puts the script in every frame. */
        EVERY_FRAME,
        /**
         * From a page local to the app, which a setting lets reach into
         * anything it frames. VidZee will not be framed by one: it allows
         * "any site", and to a browser a local page is not a site.
         */
        LOCAL_PAGE,
        /**
         * From a page with the source's own address. It does not reach a film
         * played from another site's page, nor VidCore, which cuts itself off
         * from pages at its address (document.domain).
         */
        SAME_ADDRESS
    }

    /** The ways worth trying on this WebView, best first. */
    static List<Way> ways() {
        return ways(WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER),
                WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT), features());
    }

    /**
     * WebView 101 and later say they can work every frame in the words androidx
     * looks for. 85 to 100 can too, but called it something else, so androidx
     * takes it that they cannot. Theirs is an earlier make: should it not
     * answer, there are the other ways.
     */
    static List<Way> ways(boolean canListen, boolean everyFrame, String[] features) {
        if (canListen && everyFrame) return Collections.singletonList(Way.EVERY_FRAME);
        List<Way> ways = new ArrayList<>();
        for (String feature : features) {
            if (canListen && ways.isEmpty() && feature.startsWith(EVERY_FRAME_FEATURE)) ways.add(Way.EVERY_FRAME);
        }
        ways.add(Way.LOCAL_PAGE);
        ways.add(Way.SAME_ADDRESS);
        return ways;
    }

    @SuppressLint("RestrictedApi")
    private static String[] features() {
        try {
            return WebViewGlueCommunicator.getFactory().getWebViewFeatures();
        } catch (RuntimeException | LinkageError e) {
            return new String[0];
        }
    }

    static FrameLink attach(WebView view, Way way, String sourceUrl, Listener listener) {
        Log.i(TAG, "Working the source by " + way);
        return way == Way.EVERY_FRAME ? new EveryFrame(view, listener) : new FromAround(view, way, sourceUrl, listener);
    }

    abstract void send(Object frame, String text);

    /** The address Movway's page around the source has to have. */
    abstract String home();

    /** What that page has to run. */
    abstract String homeScript();

    // ── The WebView puts the script in every frame ───────────────────────────

    private static final class EveryFrame extends FrameLink {
        EveryFrame(WebView view, Listener listener) {
            WebViewCompat.addWebMessageListener(view, NAME, ANYWHERE, (v, message, origin, mainFrame, reply) -> {
                String text = message.getData();
                if (text != null) listener.onFrame(reply, text);
            });
            String script = "(function(){" + script(view.getContext(), R.raw.player_bridge) + "\n})()";
            if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
                WebViewCompat.addDocumentStartJavaScript(view, script, ANYWHERE);
            } else {
                addByItsEarlierName(view, script);
            }
        }

        /** What androidx itself does, less its check of the name. */
        @SuppressLint("RestrictedApi")
        private static void addByItsEarlierName(WebView view, String script) {
            try {
                WebViewGlueCommunicator.getFactory().createWebView(view)
                        .addDocumentStartJavaScript(script, ANYWHERE.toArray(new String[0]));
            } catch (RuntimeException | LinkageError e) {
                Log.w(TAG, "This WebView does not work every frame after all", e);
            }
        }

        @Override
        String home() {
            return HOME;
        }

        @Override
        String homeScript() {
            return "";
        }

        @Override
        void send(Object frame, String text) {
            ((JavaScriptReplyProxy) frame).postMessage(text);
        }
    }

    // ── The script works the frames from the page around them ────────────────

    private static final class FromAround extends FrameLink {
        private final WebView view;
        private final Listener listener;
        private final String home;
        private final Handler main = new Handler(Looper.getMainLooper());
        /** Android puts the channel in the source's window too; only Movway's page knows what to say into it. */
        private final String key = UUID.randomUUID().toString();

        FromAround(WebView view, Way way, String sourceUrl, Listener listener) {
            this.view = view;
            this.listener = listener;
            Uri source = Uri.parse(sourceUrl);
            this.home = way == Way.LOCAL_PAGE ? LOCAL : source.getScheme() + "://" + source.getAuthority() + "/";
            view.getSettings().setAllowUniversalAccessFromFileURLs(way == Way.LOCAL_PAGE);
            view.addJavascriptInterface(new Door(), NAME);
        }

        @Override
        String home() {
            return home;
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
                if (FromAround.this.key.equals(key) && text != null) main.post(() -> listener.onFrame(frame, text));
            }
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
