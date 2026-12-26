package app.movway.tv;

import android.annotation.SuppressLint;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.Message;
import android.os.SystemClock;
import android.text.TextUtils;
import android.util.Log;
import android.view.InputDevice;
import android.view.MotionEvent;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import androidx.annotation.Nullable;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import com.getcapacitor.JSObject;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * Shows one source's page and works the video inside it.
 *
 * The page is framed exactly as the website frames it: same address, same
 * referrer, same sandbox. A script added to every frame (player_bridge.js)
 * finds the video and answers to the controls. Pop-ups and attempts to take
 * the page elsewhere are refused, as they are in the rest of the app.
 */
final class WebStage {
    interface Listener {
        /** The film's state, whenever it changes and at least every two seconds. */
        void onFilm(FilmState state);

        /** The page took its video away; another may follow. */
        void onFilmGone();

        /** Android closed the page to free memory, or it crashed. */
        void onPageLost();
    }

    private static final String TAG = "MovwayPlayer";
    /** The app's own origin, which is what the sources see themselves framed by. */
    private static final String HOME = "https://localhost/";
    private static final Set<String> ANYWHERE = Collections.singleton("*");

    private final Context context;
    private final FrameLayout holder;
    private final Listener listener;

    @Nullable private WebView web;
    /** The way back to whichever frame has the film. */
    @Nullable private JavaScriptReplyProxy film;
    private long filmLength;
    private long filmHeardAt;

    private long startAtMs;
    private List<String> languages = Collections.emptyList();
    private boolean cover = true;

    WebStage(Context context, FrameLayout holder, Listener listener) {
        this.context = context;
        this.holder = holder;
        this.listener = listener;
    }

    /** Whether this WebView is new enough for the controls to reach the video. */
    static boolean canControl() {
        return WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
                && WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER);
    }

    void load(PlayRequest.Source source, long positionMs, List<String> languages) {
        close();
        this.startAtMs = positionMs;
        this.languages = languages;
        this.cover = true;
        web = create();
        holder.addView(web, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        String sandbox = source.sandbox.isEmpty() ? "" : " sandbox=\"" + TextUtils.htmlEncode(source.sandbox) + "\"";
        web.loadDataWithBaseURL(HOME,
                "<!doctype html><meta name=viewport content=\"width=device-width\">"
                        + "<style>html,body{margin:0;height:100%;background:#000;overflow:hidden}"
                        + "iframe{border:0;width:100%;height:100%;display:block}</style>"
                        + "<iframe" + sandbox
                        + " allow=\"autoplay; encrypted-media; fullscreen; picture-in-picture\" allowfullscreen"
                        + " referrerpolicy=\"origin\" src=\"" + TextUtils.htmlEncode(source.urlFrom(positionMs)) + "\"></iframe>",
                "text/html", "utf-8", null);
    }

    void close() {
        film = null;
        filmLength = 0;
        if (web == null) return;
        WebView old = web;
        web = null;
        holder.removeView(old);
        old.stopLoading();
        old.destroy();
    }

    void onPause() {
        if (web != null) web.onPause();
    }

    void onResume() {
        if (web != null) web.onResume();
    }

    // ── Asking the page for things ───────────────────────────────────────────

    void play() {
        send(command("play"));
    }

    void pause() {
        send(command("pause"));
    }

    void seekTo(long ms) {
        startAtMs = ms; // should the page start over, it starts over here
        send(command("seek").put("ms", ms));
    }

    /** Show one of the video's own subtitle tracks, or none for -1. */
    void showTrack(int index) {
        send(command("track").put("i", index));
    }

    /** On: the picture alone, full screen. Off: the source's page as it was made. */
    void setCover(boolean on) {
        cover = on;
        send(command("cover").put("on", on));
    }

    private static JSObject command(String name) {
        return new JSObject().put("c", name);
    }

    private void send(JSObject message) {
        if (film != null) film.postMessage(message.toString());
    }

    // ── The pointer, for pages that expect a mouse ───────────────────────────

    void hover(float x, float y) {
        if (web == null) return;
        MotionEvent event = event(MotionEvent.ACTION_HOVER_MOVE, SystemClock.uptimeMillis(), x, y, InputDevice.SOURCE_MOUSE);
        web.dispatchGenericMotionEvent(event);
        event.recycle();
    }

    void tap(float x, float y) {
        WebView tapped = web;
        if (tapped == null) return;
        long at = SystemClock.uptimeMillis();
        MotionEvent down = event(MotionEvent.ACTION_DOWN, at, x, y, InputDevice.SOURCE_TOUCHSCREEN);
        tapped.dispatchTouchEvent(down);
        down.recycle();
        holder.postDelayed(() -> {
            if (tapped != web) return;
            MotionEvent up = event(MotionEvent.ACTION_UP, at, x, y, InputDevice.SOURCE_TOUCHSCREEN);
            tapped.dispatchTouchEvent(up);
            up.recycle();
        }, 60);
    }

    private static MotionEvent event(int action, long downAt, float x, float y, int source) {
        MotionEvent.PointerProperties finger = new MotionEvent.PointerProperties();
        finger.id = 0;
        finger.toolType = source == InputDevice.SOURCE_MOUSE ? MotionEvent.TOOL_TYPE_MOUSE : MotionEvent.TOOL_TYPE_FINGER;
        MotionEvent.PointerCoords at = new MotionEvent.PointerCoords();
        at.x = x;
        at.y = y;
        at.pressure = 1;
        at.size = 1;
        return MotionEvent.obtain(downAt, SystemClock.uptimeMillis(), action, 1,
                new MotionEvent.PointerProperties[] {finger}, new MotionEvent.PointerCoords[] {at},
                0, 0, 1, 1, 0, 0, source, 0);
    }

    // ── The page ─────────────────────────────────────────────────────────────

    @SuppressLint("SetJavaScriptEnabled")
    private WebView create() {
        WebView view = new WebView(context);
        view.setBackgroundColor(Color.BLACK);
        // The remote belongs to the controls; the page is reached by pointer only.
        view.setFocusable(false);
        view.setFocusableInTouchMode(false);

        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        // On, so that a new window arrives at onCreateWindow and can be refused;
        // off, the WebView would open it in place of the film.
        settings.setSupportMultipleWindows(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(view, true);

        view.setWebViewClient(new Client());
        view.setWebChromeClient(new Chrome());

        if (canControl()) {
            WebViewCompat.addWebMessageListener(view, "MovwayTv", ANYWHERE,
                    (v, message, origin, mainFrame, reply) -> {
                        // A page just closed may have reports still on their way. Taken
                        // for the new page's, they would start the next episode where
                        // the last one was, or call it finished before it began.
                        if (v == web) onMessage(message.getData(), reply);
                    });
            WebViewCompat.addDocumentStartJavaScript(view, script(context), ANYWHERE);
        } else {
            Log.w(TAG, "This WebView is too old for Movway's controls to reach the film");
        }
        return view;
    }

    private void onMessage(@Nullable String text, JavaScriptReplyProxy from) {
        if (text == null) return;
        JSONObject message;
        try {
            message = new JSONObject(text);
        } catch (JSONException e) {
            return;
        }
        switch (message.optString("t")) {
            case "hello":
                from.postMessage(command("setup")
                        .put("startAt", startAtMs / 1000)
                        .put("languages", PlayRequest.toArray(languages))
                        .put("cover", cover)
                        .toString());
                break;
            case "state":
                FilmState state = new FilmState(message);
                long now = SystemClock.elapsedRealtime();
                // Any frame may hold a video. The film is the longest; the rest
                // are adverts and previews, unless the film has gone quiet.
                if (from != film && film != null && now - filmHeardAt < 6000 && state.durationMs <= filmLength) return;
                film = from;
                filmLength = state.durationMs;
                filmHeardAt = now;
                if (state.started) startAtMs = state.positionMs;
                listener.onFilm(state);
                break;
            case "gone":
                if (from != film) return;
                film = null;
                listener.onFilmGone();
                break;
            default:
        }
    }

    @Nullable private static String script;

    private static String script(Context context) {
        if (script != null) return script;
        try (InputStream in = context.getResources().openRawResource(R.raw.player_bridge);
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096];
            int read;
            while ((read = in.read(buffer)) != -1) out.write(buffer, 0, read);
            script = out.toString("UTF-8");
        } catch (IOException e) {
            throw new IllegalStateException(e); // it is inside the APK
        }
        return script;
    }

    private final class Client extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri to = request.getUrl();
            String scheme = to.getScheme() == null ? "" : to.getScheme().toLowerCase(Locale.ROOT);
            // Inside the frame a source goes where it likes on the web. The page
            // around it stays put, and nothing opens another app.
            boolean refuse = request.isForMainFrame() || !(scheme.equals("https") || scheme.equals("http"));
            if (refuse) Log.i(TAG, "Refused to go to " + scheme + "://" + to.getHost());
            return refuse;
        }

        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            Log.w(TAG, "The page's process went away");
            if (view == web) {
                close();
                listener.onPageLost();
            }
            return true; // dealt with: without this Android closes the whole app
        }
    }

    private static final class Chrome extends WebChromeClient {
        @Override
        public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, Message resultMsg) {
            Log.i(TAG, "Refused a new window");
            return false;
        }

        @Override
        public void onPermissionRequest(PermissionRequest request) {
            for (String wanted : request.getResources()) {
                if (PermissionRequest.RESOURCE_PROTECTED_MEDIA_ID.equals(wanted)) {
                    request.grant(new String[] {wanted});
                    return;
                }
            }
            request.deny();
        }

        @Override
        public Bitmap getDefaultVideoPoster() {
            // The default is a grey play button, drawn over the film while it loads.
            return Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888);
        }
    }
}
