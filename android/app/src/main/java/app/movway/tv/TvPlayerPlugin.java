package app.movway.tv;

import android.content.Intent;

import androidx.annotation.Nullable;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Hands a title to Android TV's own player and hears back how far it got.
 *
 * The request stays in this process rather than travelling in the intent: a
 * long-running series lists hundreds of episodes, and Android refuses an
 * intent of that size outright.
 */
@CapacitorPlugin(name = "TvPlayer")
public class TvPlayerPlugin extends Plugin {
    @Nullable private static TvPlayerPlugin current;
    @Nullable private static PlayRequest request;

    @Nullable private PluginCall waiting;

    @Override
    public void load() {
        current = this;
    }

    @Nullable
    static PlayRequest request() {
        return request;
    }

    /** Resolves when the viewer comes back, with where they got to. */
    @PluginMethod
    public void play(PluginCall call) {
        try {
            request = new PlayRequest(call.getData());
        } catch (Exception e) {
            call.reject("Nothing playable was asked for: " + e.getMessage());
            return;
        }
        if (waiting != null) waiting.resolve(new JSObject());
        waiting = call;
        getActivity().startActivity(new Intent(getContext(), PlayerActivity.class));
    }

    /** Called by the player as the film goes on, and once more when it closes. */
    static void report(JSObject progress, boolean closed) {
        TvPlayerPlugin plugin = current;
        if (plugin == null) return;
        // With nobody waiting, the page that asked was lost and is being made
        // again; keep what it missed until it listens.
        plugin.notifyListeners("progress", progress, plugin.waiting == null);
        if (!closed) return;
        request = null;
        if (plugin.waiting != null) plugin.waiting.resolve(progress);
        plugin.waiting = null;
    }
}
