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

import com.getcapacitor.JSObject;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.Collections;
import java.util.List;
import java.util.Locale;

/**
 * Shows one source's page and works the video inside it.
 *
 * The page is framed as the website frames it: same address, same sandbox. A
 * script {@link FrameLink} connects to every frame (player_bridge.js) finds the
 * video and answers to the controls. Pop-ups and attempts to take the page
 * elsewhere are refused, as they are in the rest of the app.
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
    /** How long a source's page has to answer once it has loaded, before it is approached the wider way. */
    private static final long ANSWER_MS = 3000;

    private final Context context;
    private final FrameLayout holder;
    private final Listener listener;

    @Nullable private WebView web;
    @Nullable private FrameLink link;
    /** Whichever frame has the film, for {@link FrameLink#send}. */
    @Nullable private Object film;
    /** The script works the source's page, whether or not that has a film yet. */
    private boolean reached;
    @Nullable private PlayRequest.Source source;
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

    void load(PlayRequest.Source source, long positionMs, List<String> languages) {
        this.languages = languages;
        this.cover = true;
        open(source, positionMs, source.nested);
    }

    private void open(PlayRequest.Source source, long positionMs, boolean wide) {
        close();
        this.source = source;
        this.startAtMs = positionMs;
        web = create();
        holder.addView(web, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        String sandbox = source.sandbox.isEmpty() ? "" : " sandbox=\"" + TextUtils.htmlEncode(source.sandbox) + "\"";
        String script = link.homeScript();
        web.loadDataWithBaseURL(link.home(source.url, wide),
                "<!doctype html><meta name=viewport content=\"width=device-width\">"
                        + "<style>html,body{margin:0;height:100%;background:#000;overflow:hidden}"
                        + "iframe{border:0;width:100%;height:100%;display:block}</style>"
                        + (script.isEmpty() ? "" : "<script>" + script + "</script>")
                        + "<iframe" + sandbox
                        + " allow=\"autoplay; encrypted-media; fullscreen; picture-in-picture\" allowfullscreen"
                        + " referrerpolicy=\"origin\" src=\"" + TextUtils.htmlEncode(source.urlFrom(positionMs)) + "\"></iframe>",
                "text/html", "utf-8", null);
    }

    void close() {
        film = null;
        filmLength = 0;
        reached = false;
        link = null;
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

    /** Whether the controls have found their way into the source's page. */
    boolean hasReachedPage() {
        return reached;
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
        if (film != null && link != null) link.send(film, message.toString());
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
        // On, so that a new window arrives at onCreateWindow; off, the WebView
        // would open it in place of the film.
        settings.setSupportMultipleWindows(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(view, true);

        // Kept apart from the field: a page just closed may have reports still on
        // their way. Taken for the new page's, they would start the next episode
        // where the last one was, or call it finished before it began.
        link = FrameLink.attach(view, (frame, text) -> {
            if (view == web) onMessage(frame, text);
        });
        view.setWebViewClient(new Client());
        view.setWebChromeClient(new Chrome());
        return view;
    }

    private void onMessage(Object from, String text) {
        JSONObject message;
        try {
            message = new JSONObject(text);
        } catch (JSONException e) {
            return;
        }
        switch (message.optString("t")) {
            case "hello":
                if (!message.optBoolean("outer")) reached = true;
                if (link != null) link.send(from, command("setup")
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
                if (!from.equals(film) && film != null && now - filmHeardAt < 6000 && state.durationMs <= filmLength) return;
                film = from;
                filmLength = state.durationMs;
                filmHeardAt = now;
                if (state.started) startAtMs = state.positionMs;
                listener.onFilm(state);
                break;
            case "gone":
                if (!from.equals(film)) return;
                film = null;
                listener.onFilmGone();
                break;
            default:
        }
    }

    private final class Client extends WebViewClient {
        /**
         * An old WebView reaches a source under the address it was given. One
         * that has moved to another answers from there, and is out of reach.
         */
        @Override
        public void onPageFinished(WebView view, String url) {
            holder.postDelayed(() -> {
                if (view != web || reached || source == null || link == null || !link.canGoWider()) return;
                Log.i(TAG, source.name + " is not where it was; reaching it the wider way");
                open(source, startAtMs, true);
            }, ANSWER_MS);
        }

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

    private final class Chrome extends WebChromeClient {
        /**
         * An advert that is told its window was refused tries again on the next
         * press, and the next, so that OK never gets to the play button behind
         * it. It is given a window instead: one that can load nothing, is not on
         * the screen, and is gone in a moment.
         */
        @Override
        public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, Message resultMsg) {
            Log.i(TAG, "Gave a new window nowhere to go");
            WebView nowhere = new WebView(context);
            nowhere.getSettings().setBlockNetworkLoads(true);
            ((WebView.WebViewTransport) resultMsg.obj).setWebView(nowhere);
            resultMsg.sendToTarget();
            holder.postDelayed(nowhere::destroy, 1000);
            return true;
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
