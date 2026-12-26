package app.movway.tv;

import android.os.Bundle;
import android.util.Log;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebView;

import androidx.annotation.Nullable;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

public class MainActivity extends BridgeActivity {
    private static final String TAG = "Movway";

    /** The page to go back to after its process was lost. */
    @Nullable private static String reopenAt;
    private static long lostAt;

    /** A second copy of this screen, opened over whatever Movway was showing. */
    private boolean duplicate;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // The TV's home screen, an installer's "Open" button and a file manager
        // each start the app a little differently, and Android answers a start
        // it hasn't seen before with a new copy on top: a blank screen over a
        // paused film. Stepping aside leaves the viewer where they were.
        duplicate = !isTaskRoot();
        // Local plugins are not discovered automatically; without this the web
        // layer's calls to "Updater" resolve to nothing.
        registerPlugin(UpdatePlugin.class);
        // Stops embedded players' ads opening windows or taking the app elsewhere.
        registerPlugin(PopupGuardPlugin.class);
        // Plays titles in Android TV's own player rather than in the page.
        registerPlugin(TvPlayerPlugin.class);
        super.onCreate(savedInstanceState);

        if (duplicate) {
            finish();
            overridePendingTransition(0, 0);
            return;
        }
        if (getBridge() == null) return;
        getBridge().addWebViewListener(new WebViewListener() {
            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                startAgain(view.getUrl());
                return true;
            }
        });
        if (reopenAt != null) {
            getBridge().getWebView().loadUrl(reopenAt);
            reopenAt = null;
        }
    }

    @Override
    protected void load() {
        if (!duplicate) super.load();
    }

    /**
     * Android stops the process that draws pages when a TV runs short of
     * memory, which is most likely while a film plays. Unanswered, that closes
     * the whole app, film included. The page cannot be revived, so the screen
     * is made again where it was. Twice in quick succession means the page
     * itself is the trouble, and then it starts from the beginning.
     */
    private void startAgain(@Nullable String url) {
        // A page from before the last restart can report the same loss.
        if (isFinishing() || isDestroyed()) return;
        long now = System.currentTimeMillis();
        boolean again = now - lostAt < 20_000;
        lostAt = now;
        reopenAt = again ? null : url;
        Log.w(TAG, "The page's process went away; opening it again");
        recreate();
    }
}
