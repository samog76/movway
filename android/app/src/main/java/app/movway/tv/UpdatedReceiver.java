package app.movway.tv;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.util.Log;

/**
 * Opens Movway again once it has replaced itself.
 *
 * Installing ends the running app, which leaves the viewer looking at the home
 * screen. Android 9 and older let the new build put itself back; later ones
 * refuse, quietly, and the update screen has told the viewer to expect that.
 */
public class UpdatedReceiver extends BroadcastReceiver {
    private static final String FILE = "movway-update";
    private static final String STARTED = "started";
    private static final long LIMIT_MS = 15 * 60_000;

    /** Noted just before an install, so that one done any other way opens nothing. */
    static void expect(Context context) {
        prefs(context).edit().putLong(STARTED, System.currentTimeMillis()).commit();
    }

    static void forget(Context context) {
        prefs(context).edit().remove(STARTED).apply();
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (!Intent.ACTION_MY_PACKAGE_REPLACED.equals(intent.getAction())) return;
        long ago = System.currentTimeMillis() - prefs(context).getLong(STARTED, 0);
        forget(context);
        if (ago < 0 || ago > LIMIT_MS) return;
        try {
            context.startActivity(new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        } catch (Exception e) {
            Log.i("Movway", "Android left the new version closed", e);
        }
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(FILE, Context.MODE_PRIVATE);
    }
}
