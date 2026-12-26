package app.movway.tv;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.util.Log;

import androidx.activity.result.ActivityResult;
import androidx.annotation.Nullable;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

/**
 * Updating Movway from inside Movway.
 *
 * Sideloaded builds get no store to update them, so without this the only way
 * to take a new version is to find the download page on another device and
 * install by hand, which on a TV means a keyboard on screen and a browser
 * nobody wants to use.
 *
 * The work here is the part the page cannot do: fetch the APK, prove it
 * arrived intact and can replace this app, and have Android install it.
 * Whether there is an update at all, and what the viewer is told, belongs to
 * the web layer.
 *
 * Installing goes through {@link PackageInstaller} rather than by opening the
 * file. Opening it says nothing back, so a refused install looked exactly like
 * a button that does nothing. A session reports how it went.
 */
@CapacitorPlugin(name = "Updater")
public class UpdatePlugin extends Plugin {
    private static final String TAG = "MovwayUpdater";

    /** Cache rather than files: a half-taken update is rubbish worth losing. */
    private static final String APK_NAME = "movway-update.apk";
    private static final String ACTION_STATUS = "app.movway.tv.INSTALL_STATUS";

    // Why an update did not happen. The web layer words each of these.
    private static final String DOWNLOAD = "DOWNLOAD";
    private static final String DAMAGED = "DAMAGED";
    private static final String NOT_NEWER = "NOT_NEWER";
    private static final String OTHER_KEY = "OTHER_KEY";
    private static final String CANCELLED = "CANCELLED";
    private static final String NO_ROOM = "NO_ROOM";
    private static final String REFUSED = "REFUSED";

    /** The install waiting on Android, and the receiver it will answer to. */
    @Nullable private PluginCall installing;
    @Nullable private BroadcastReceiver receiver;

    @PluginMethod
    public void currentVersion(PluginCall call) {
        try {
            PackageInfo info = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            JSObject result = new JSObject();
            result.put("version", info.versionName);
            result.put("versionCode", codeOf(info));
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Could not read the installed version: " + e.getMessage());
        }
    }

    // ── Permission ───────────────────────────────────────────────────────────

    private boolean mayInstall() {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.O
                || getContext().getPackageManager().canRequestPackageInstalls();
    }

    @PluginMethod
    public void canInstall(PluginCall call) {
        call.resolve(new JSObject().put("granted", mayInstall()));
    }

    /**
     * Opens the switch that lets Movway install, and answers once the viewer is
     * back, with what they decided. Some TVs have no screen of that name;
     * there, the nearest settings screen opens and `where` says which.
     */
    @PluginMethod
    public void requestInstallPermission(PluginCall call) {
        if (mayInstall()) {
            call.resolve(new JSObject().put("granted", true).put("where", "none"));
            return;
        }
        Uri self = Uri.parse("package:" + getContext().getPackageName());
        String[] names = {"switch", "app", "settings"};
        Intent[] screens = {
            new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, self),
            new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, self),
            new Intent(Settings.ACTION_SETTINGS),
        };
        for (int i = 0; i < screens.length; i++) {
            try {
                call.getData().put("where", names[i]);
                startActivityForResult(call, screens[i], "permissionReturned");
                return;
            } catch (Exception e) {
                // This TV has no such screen, or will not open it. Try the next.
                Log.w(TAG, "Could not open " + screens[i].getAction(), e);
            }
        }
        call.reject("This TV has no screen for allowing installs", REFUSED);
    }

    @ActivityCallback
    private void permissionReturned(@Nullable PluginCall call, ActivityResult result) {
        if (call == null) return;
        call.resolve(new JSObject().put("granted", mayInstall()).put("where", call.getString("where", "")));
    }

    // ── Download ─────────────────────────────────────────────────────────────

    private File apk() {
        return new File(getContext().getCacheDir(), APK_NAME);
    }

    /**
     * Fetches the APK and checks it: that every byte arrived, that it is this
     * app, newer, and signed by the same key. Android would refuse it for any
     * of those too, but without saying which.
     */
    @PluginMethod
    public void download(PluginCall call) {
        String url = call.getString("url", "");
        String expected = call.getString("sha256", "");
        if (url == null || !url.startsWith("https://")) {
            call.reject("No download address given", DOWNLOAD);
            return;
        }
        // On its own thread: Android refuses network calls on the main one.
        new Thread(() -> {
            try {
                String hash = fetch(url);
                if (expected != null && !expected.isEmpty() && !hash.equalsIgnoreCase(expected)) {
                    discard();
                    call.reject("The file does not match the one published", DAMAGED);
                    return;
                }
                String fault = faultWith(apk());
                if (fault != null) {
                    discard();
                    call.reject("The downloaded build cannot replace this one", fault);
                    return;
                }
                call.resolve();
            } catch (Exception e) {
                discard();
                boolean full = getContext().getCacheDir().getUsableSpace() < 5_000_000;
                call.reject(e.getMessage() == null ? e.toString() : e.getMessage(), full ? NO_ROOM : DOWNLOAD);
            }
        }, "movway-update").start();
    }

    /** Writes the file into the cache and returns its SHA-256. */
    private String fetch(String url) throws Exception {
        discard();
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        try {
            connection.setConnectTimeout(30_000);
            connection.setReadTimeout(60_000);
            int status = connection.getResponseCode();
            if (status != HttpURLConnection.HTTP_OK) throw new Exception("The server answered " + status);

            long total = connection.getContentLength();
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            try (InputStream in = connection.getInputStream(); OutputStream out = new FileOutputStream(apk())) {
                byte[] buffer = new byte[32_768];
                long received = 0;
                int shown = -1;
                int read;
                while ((read = in.read(buffer)) != -1) {
                    out.write(buffer, 0, read);
                    digest.update(buffer, 0, read);
                    received += read;
                    // Only on a change, or a slow line would post thousands of
                    // identical events at the web layer.
                    int percent = total > 0 ? (int) (received * 100 / total) : -1;
                    if (percent == shown) continue;
                    shown = percent;
                    notifyListeners("progress", new JSObject()
                            .put("percent", percent).put("received", received).put("total", total));
                }
                if (total > 0 && received != total) throw new Exception("The connection dropped part-way");
            }
            StringBuilder hex = new StringBuilder();
            for (byte b : digest.digest()) hex.append(String.format("%02x", b));
            return hex.toString();
        } finally {
            connection.disconnect();
        }
    }

    private void discard() {
        File file = apk();
        if (file.exists() && !file.delete()) Log.w(TAG, "Could not remove the last download");
    }

    /** Why Android would refuse this file, or null when it should not. */
    @Nullable
    private String faultWith(File file) throws PackageManager.NameNotFoundException {
        PackageManager pm = getContext().getPackageManager();
        String self = getContext().getPackageName();
        PackageInfo fresh = pm.getPackageArchiveInfo(file.getPath(), signatureFlag());
        if (fresh == null || !self.equals(fresh.packageName)) return DAMAGED;
        PackageInfo mine = pm.getPackageInfo(self, signatureFlag());
        if (codeOf(fresh) <= codeOf(mine)) return NOT_NEWER;
        Set<Signature> theirs = signers(fresh);
        // Older Androids do not always read signatures out of a file. Then
        // there is nothing to compare, and the installer has the last word.
        if (!theirs.isEmpty() && !theirs.equals(signers(mine))) return OTHER_KEY;
        return null;
    }

    private static int signatureFlag() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? PackageManager.GET_SIGNING_CERTIFICATES
                : PackageManager.GET_SIGNATURES;
    }

    private static Set<Signature> signers(PackageInfo info) {
        Signature[] list;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            list = info.signingInfo == null ? null : info.signingInfo.getApkContentsSigners();
        } else {
            list = info.signatures;
        }
        return list == null ? new HashSet<>() : new HashSet<>(Arrays.asList(list));
    }

    private static long codeOf(PackageInfo info) {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? info.getLongVersionCode() : info.versionCode;
    }

    // ── Install ──────────────────────────────────────────────────────────────

    /**
     * Hands the checked file to Android. Succeeding replaces this very app and
     * ends it, so the only answers that ever arrive here are the other ones.
     */
    @PluginMethod
    public void install(PluginCall call) {
        File file = apk();
        if (!file.exists()) {
            call.reject("There is no downloaded update to install", DOWNLOAD);
            return;
        }
        if (installing != null) installing.reject("Started again", CANCELLED);
        installing = call;
        new Thread(() -> {
            try {
                PackageInstaller installer = getContext().getPackageManager().getPackageInstaller();
                PackageInstaller.SessionParams params =
                        new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
                params.setAppPackageName(getContext().getPackageName());
                params.setSize(file.length());
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    // An app that put itself here may replace itself without a
                    // second confirmation. The first time, Android still asks.
                    params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
                }
                int id = installer.createSession(params);
                try (PackageInstaller.Session session = installer.openSession(id)) {
                    try (InputStream in = new FileInputStream(file);
                         OutputStream out = session.openWrite("movway", 0, file.length())) {
                        byte[] buffer = new byte[65_536];
                        int read;
                        while ((read = in.read(buffer)) != -1) out.write(buffer, 0, read);
                        session.fsync(out);
                    }
                    listen();
                    UpdatedReceiver.expect(getContext());
                    Intent status = new Intent(ACTION_STATUS).setPackage(getContext().getPackageName());
                    int flags = PendingIntent.FLAG_UPDATE_CURRENT
                            | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? PendingIntent.FLAG_MUTABLE : 0);
                    session.commit(PendingIntent.getBroadcast(getContext(), id, status, flags).getIntentSender());
                }
            } catch (Exception e) {
                Log.w(TAG, "The install could not start", e);
                settle(e.getMessage() == null ? e.toString() : e.getMessage(), REFUSED);
            }
        }, "movway-install").start();
    }

    private synchronized void listen() {
        if (receiver != null) return;
        receiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                onStatus(intent);
            }
        };
        ContextCompat.registerReceiver(getContext(), receiver, new IntentFilter(ACTION_STATUS),
                ContextCompat.RECEIVER_NOT_EXPORTED);
    }

    private void onStatus(Intent intent) {
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        String message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
        Log.i(TAG, "Android says " + status + " " + message);
        switch (status) {
            case PackageInstaller.STATUS_PENDING_USER_ACTION:
                Intent confirm = confirmation(intent);
                Activity activity = getActivity();
                if (confirm == null || activity == null) {
                    settle("Android gave no way to confirm", REFUSED);
                    return;
                }
                try {
                    activity.startActivity(confirm);
                    notifyListeners("confirming", new JSObject());
                } catch (Exception e) {
                    settle(e.getMessage(), REFUSED);
                }
                break;
            case PackageInstaller.STATUS_SUCCESS:
                if (installing != null) installing.resolve();
                installing = null;
                break;
            case PackageInstaller.STATUS_FAILURE_ABORTED:
                settle(message, CANCELLED);
                break;
            case PackageInstaller.STATUS_FAILURE_CONFLICT:
                settle(message, OTHER_KEY);
                break;
            case PackageInstaller.STATUS_FAILURE_STORAGE:
                settle(message, NO_ROOM);
                break;
            case PackageInstaller.STATUS_FAILURE_INVALID:
                settle(message, DAMAGED);
                break;
            default:
                // Android reports a different signing key as a plain failure on
                // some versions, and names it only in the text.
                boolean key = message != null && message.contains("UPDATE_INCOMPATIBLE");
                settle(message, key ? OTHER_KEY : REFUSED);
        }
    }

    @Nullable
    @SuppressWarnings("deprecation")
    private static Intent confirmation(Intent intent) {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                ? intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent.class)
                : intent.getParcelableExtra(Intent.EXTRA_INTENT);
    }

    private void settle(@Nullable String message, String code) {
        PluginCall call = installing;
        installing = null;
        UpdatedReceiver.forget(getContext());
        if (call != null) call.reject(message == null ? "Android did not install it" : message, code);
    }

    @Override
    protected void handleOnDestroy() {
        if (receiver != null) getContext().unregisterReceiver(receiver);
        receiver = null;
    }
}
