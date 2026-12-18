package app.movway.tv;

import android.net.Uri;
import android.os.Message;
import android.util.Log;
import android.webkit.WebView;

import com.getcapacitor.BridgeWebChromeClient;
import com.getcapacitor.Plugin;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Keeps embedded players' ads from leaving the app.
 *
 * Every playback source tested opens ad windows or loads pop-under scripts,
 * and they refuse to play inside a sandboxed iframe, the only way a web page
 * can forbid that. The app's own WebView can refuse it below anything those
 * scripts can see:
 *
 *   1. New windows. Multi-window support is switched on so that every
 *      window.open, target=_blank link and form arrives at onCreateWindow,
 *      which declines it. The opener gets null and nothing navigates. Left
 *      off, Android's default, the WebView loads the pop-up's address in
 *      place of the app instead.
 *   2. Redirects of the whole app. Capacitor offers each URL the app's page
 *      is about to load to plugins first; anything off the app's own origin
 *      is cancelled here rather than handed to Android to open elsewhere.
 *
 * Players are untouched: they load in iframes, which neither path involves.
 * Each refusal is logged under the tag below, visible through
 * chrome://inspect or `adb logcat -s MovwayPopupGuard`.
 */
@CapacitorPlugin(name = "PopupGuard")
public class PopupGuardPlugin extends Plugin {
    private static final String TAG = "MovwayPopupGuard";

    @Override
    public void load() {
        // Runs during bridge start-up on the main thread, after Capacitor has
        // installed its own client, so this replacement is the one that stays.
        WebView webView = getBridge().getWebView();
        webView.getSettings().setSupportMultipleWindows(true);
        webView.setWebChromeClient(
            new BridgeWebChromeClient(getBridge()) {
                @Override
                public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, Message resultMsg) {
                    Log.i(TAG, "Refused a new window" + (isUserGesture ? " opened by a click" : ""));
                    return false;
                }
            }
        );
    }

    @Override
    public Boolean shouldOverrideLoad(Uri url) {
        if (NavigationPolicy.decide(url.toString()) == NavigationPolicy.Decision.BLOCK) {
            Log.i(TAG, "Blocked the app being sent to " + url.getScheme() + "://" + url.getHost());
            return true;
        }
        return null;
    }
}
