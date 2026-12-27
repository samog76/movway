package app.movway.tv;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.ProgressBar;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.fragment.app.FragmentActivity;
import androidx.media3.common.C;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.session.MediaSession;

import com.getcapacitor.JSObject;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * The film, full screen, under Android TV's own controls.
 *
 * Two kinds of thing play here. Most titles come from a source's page, whose
 * video {@link WebStage} fills the screen with and {@link PagePlayer} presents
 * to Android as a player. A stream from the viewer's own backend is played by
 * Media3 itself ({@link DirectPlayer}). Everything above that line is the same
 * for both: the controls, the media session, the remote.
 */
@UnstableApi
public final class PlayerActivity extends FragmentActivity
        implements ControlsFragment.Host, WebStage.Listener, PagePlayer.Driver, PointerView.Listener {

    /** A source that has shown no film by now is not going to. */
    private static final long START_TIMEOUT_MS = 40_000;
    /** Once a film has been found but not yet begun, it gets longer. */
    private static final long FOUND_TIMEOUT_MS = 40_000;
    /** A page that waits for a click is shown after this long, pointer ready. */
    private static final long CLICK_WAIT_MS = 5_000;
    /** A page the controls have not found their way into by now is shown as it is. */
    private static final long REACH_WAIT_MS = 20_000;
    private static final long REPORT_EVERY_MS = 15_000;
    private static final int NEXT_IN_SECONDS = 10;
    /** Shorter than this is an advert that ended, not the film. */
    private static final long SHORTEST_FILM_MS = 120_000;

    private final Handler handler = new Handler(Looper.getMainLooper());

    private PlayRequest request;
    private int index;

    private Player player;
    @Nullable private PagePlayer page;
    @Nullable private WebStage stage;
    @Nullable private DirectPlayer direct;
    private MediaSession session;

    @Nullable private PlayRequest.Source source;
    private boolean sourceChosen;
    private final Set<String> tried = new HashSet<>();
    /** The picture is on screen. */
    private boolean started;
    private boolean found;
    /** The pointer was brought up by the app rather than asked for. */
    private boolean pointerOffered;
    @Nullable private FilmState film;
    /** -1 for none, null while the viewer has not chosen. */
    /** What the wanted subtitles may be called; kept from one episode, or source, to the next. */
    private List<String> languages = new ArrayList<>();
    private boolean subtitlesOff;

    private ControlsFragment controls;
    private PickPanel panel;
    private PointerView pointer;
    private TextView pointerHint;
    private View loading;
    private View spinner;
    private View failed;
    private TextView status;
    private View next;
    private TextView nextWhen;
    private int nextIn;

    private final SkipPlan skip = new SkipPlan();
    private View skipBar;
    private TextView skipAmount;
    private TextView skipTime;
    private ProgressBar skipProgress;

    private boolean closed;
    private boolean finishedItem;

    // ── Coming and going ─────────────────────────────────────────────────────

    @Override
    protected void onCreate(@Nullable Bundle state) {
        super.onCreate(null); // nothing to restore: the film is reopened, not rebuilt
        PlayRequest asked = TvPlayerPlugin.request();
        if (asked == null) {
            // Android closed the app behind this screen and brought back only this.
            closed = true;
            finish();
            return;
        }
        request = asked;
        languages = new ArrayList<>(asked.languages);
        index = asked.index;
        sourceChosen = asked.sourceChosen;

        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        setContentView(R.layout.activity_player);
        goFullScreen();
        findViews();

        if (request.isDirect()) {
            direct = new DirectPlayer(this, findViewById(R.id.player_stage), request);
            player = direct.player();
        } else {
            stage = new WebStage(this, findViewById(R.id.player_stage), this);
            page = new PagePlayer(request, this);
            player = page;
        }
        player.addListener(new Player.Listener() {
            @Override
            public void onIsPlayingChanged(boolean playing) {
                keepScreenOn(playing || !started);
                if (!playing) report(false);
            }

            @Override
            public void onRenderedFirstFrame() {
                if (direct != null) onStarted();
            }

            @Override
            public void onPlaybackStateChanged(int playbackState) {
                if (direct != null && playbackState == Player.STATE_ENDED) onEnded();
            }

            @Override
            public void onPlayerError(@NonNull PlaybackException error) {
                if (direct != null && !direct.tryNextStream()) fail("The stream would not play.");
            }
        });
        session = new MediaSession.Builder(this, player).setId("movway-" + SystemClock.elapsedRealtime()).build();

        controls = new ControlsFragment();
        getSupportFragmentManager().beginTransaction().replace(R.id.player_controls, controls).commitNow();

        showArt();
        open(index, request.positionMs, null);
        handler.postDelayed(reporter, REPORT_EVERY_MS);
    }

    private void findViews() {
        View root = findViewById(R.id.player_root);
        panel = new PickPanel(root);
        pointer = findViewById(R.id.player_pointer);
        pointer.setListener(this);
        pointerHint = findViewById(R.id.player_pointer_hint);
        loading = findViewById(R.id.player_loading);
        spinner = findViewById(R.id.player_spinner);
        failed = findViewById(R.id.player_failed);
        status = findViewById(R.id.player_status);
        next = findViewById(R.id.player_next);
        nextWhen = findViewById(R.id.player_next_when);
        skipBar = findViewById(R.id.player_skip);
        skipAmount = findViewById(R.id.player_skip_amount);
        skipTime = findViewById(R.id.player_skip_time);
        skipProgress = findViewById(R.id.player_skip_bar);

        findViewById(R.id.player_retry).setOnClickListener(v -> {
            tried.clear();
            open(index, position(), source);
        });
        findViewById(R.id.player_other_source).setOnClickListener(v -> openSources());
        findViewById(R.id.player_leave).setOnClickListener(v -> finish());
        findViewById(R.id.player_next_now).setOnClickListener(v -> openItem(index + 1));
        findViewById(R.id.player_next_stop).setOnClickListener(v -> finish());
    }

    private void goFullScreen() {
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        bars.hide(WindowInsetsCompat.Type.systemBars());
        bars.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
    }

    private void keepScreenOn(boolean on) {
        View root = findViewById(R.id.player_root);
        root.setKeepScreenOn(on);
        if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }

    @Override
    protected void onStart() {
        super.onStart();
        if (stage == null) return;
        stage.onResume();
        // A slow page may have been frozen before it heard the pause that went with leaving.
        if (player != null && !player.getPlayWhenReady()) player.pause();
    }

    @Override
    protected void onStop() {
        super.onStop();
        if (request == null || closed) return;
        // Home, or another app, or the TV switched off: hold the film here.
        report(false);
        if (player != null) player.pause();
        handler.removeCallbacks(countdown);
        if (stage != null && !isFinishing()) {
            WebStage left = stage;
            // The page needs a moment to hear about the pause before it is frozen.
            handler.postDelayed(() -> {
                if (!getLifecycle().getCurrentState().isAtLeast(androidx.lifecycle.Lifecycle.State.STARTED)) left.onPause();
            }, 400);
        }
    }

    @Override
    public void finish() {
        close();
        super.finish();
        overridePendingTransition(0, 0);
    }

    @Override
    protected void onDestroy() {
        close();
        super.onDestroy();
    }

    private void close() {
        if (closed) return;
        report(true);
        closed = true;
        handler.removeCallbacksAndMessages(null);
        if (session != null) session.release();
        if (stage != null) stage.close();
        if (direct != null) direct.release();
        else if (player != null) player.release();
    }

    // ── What the web layer keeps: where the viewer got to ────────────────────

    private final Runnable reporter = new Runnable() {
        @Override
        public void run() {
            if (player != null && player.isPlaying()) report(false);
            handler.postDelayed(this, REPORT_EVERY_MS);
        }
    };

    private long position() {
        return direct != null ? player.getCurrentPosition() : page != null ? page.position() : 0;
    }

    private long duration() {
        long length = direct != null ? player.getDuration() : page != null ? page.duration() : -1;
        return length == C.TIME_UNSET ? -1 : length;
    }

    private void report(boolean closing) {
        if (closed || request == null) return;
        JSObject out = new JSObject();
        out.put("index", index);
        out.put("positionMs", started ? position() : request.index == index ? request.positionMs : 0);
        out.put("durationMs", duration());
        out.put("finished", finishedItem);
        out.put("started", started);
        out.put("source", source == null ? "" : source.id);
        out.put("sourceChosen", sourceChosen);
        out.put("closed", closing);
        TvPlayerPlugin.report(out, closing);
    }

    // ── Opening something ────────────────────────────────────────────────────

    private PlayRequest.Item item() {
        return request.items.get(index);
    }

    /** Start a part of the queue from a source, or from the usual one for null. */
    private void open(int at, long positionMs, @Nullable PlayRequest.Source from) {
        if (at != index) {
            tried.clear();
        }
        index = at;
        started = false;
        found = false;
        finishedItem = false;
        film = null;
        hideNext();
        panel.close();
        leavePointer();
        skip.finish();
        skipBar.setVisibility(View.GONE);
        handler.removeCallbacks(giveUp);
        handler.removeCallbacks(offerPointer);
        handler.removeCallbacks(showUnreached);
        controls.hideControlsOverlay(false);

        ((TextView) findViewById(R.id.player_title)).setText(request.title);
        TextView label = findViewById(R.id.player_subtitle);
        label.setText(item().label);
        label.setVisibility(item().label.isEmpty() ? View.GONE : View.VISIBLE);
        loading.animate().cancel();
        loading.setAlpha(1);
        loading.setVisibility(View.VISIBLE);
        spinner.setVisibility(View.VISIBLE);
        failed.setVisibility(View.GONE);
        controls.refresh();
        controls.showsWaiting(false);
        keepScreenOn(true);

        if (direct != null) {
            status.setText("");
            direct.open(positionMs);
            return;
        }

        source = from != null ? from : PlayRequest.first(item(), source != null ? source.id : request.sourceId);
        if (source == null || stage == null || page == null) {
            fail("There is no source for this title.");
            return;
        }
        tried.add(source.id);
        if (from == null || status.getText().length() == 0) status.setText("Starting on " + source.name);
        page.opening(index, positionMs);
        stage.load(source, positionMs, languages);
        if (source.needsClick) {
            handler.postDelayed(offerPointer, CLICK_WAIT_MS);
        } else {
            handler.postDelayed(giveUp, START_TIMEOUT_MS);
            handler.postDelayed(showUnreached, REACH_WAIT_MS);
        }
    }

    /**
     * The film may well be playing behind the loading screen of a page the
     * controls cannot get into. Seen and clicked beats not seen.
     */
    private final Runnable showUnreached = () -> {
        if (started || stage == null || stage.hasReachedPage() || hasFailed()) return;
        handler.removeCallbacks(this.giveUp);
        this.offerPointer.run();
    };

    /** The source showed nothing. Try the next, unless the viewer picked this one. */
    private final Runnable giveUp = () -> {
        if (started || source == null || afterPanel(this.giveUp)) return;
        PlayRequest.Source other = null;
        if (!sourceChosen) {
            for (PlayRequest.Source s : item().sources) {
                if (s.auto && !tried.contains(s.id)) {
                    other = s;
                    break;
                }
            }
        }
        if (other == null) {
            fail(source.name + " didn't start this title.");
            return;
        }
        status.setText(source.name + " didn't start. Trying " + other.name);
        open(index, position(), other);
    };

    /** Someone reading a list keeps it; what was due happens once they are done. */
    private boolean afterPanel(Runnable due) {
        if (!panel.isOpen()) return false;
        handler.postDelayed(due, 1_000);
        return true;
    }

    private void fail(String why) {
        handler.removeCallbacks(giveUp);
        handler.removeCallbacks(offerPointer);
        handler.removeCallbacks(showUnreached);
        if (stage != null) stage.close();
        leavePointer();
        loading.setAlpha(1);
        loading.setVisibility(View.VISIBLE);
        spinner.setVisibility(View.GONE);
        status.setText(why);
        failed.setVisibility(View.VISIBLE);
        findViewById(R.id.player_other_source).setVisibility(direct == null ? View.VISIBLE : View.GONE);
        findViewById(R.id.player_retry).requestFocus();
        keepScreenOn(false);
    }

    private boolean hasFailed() {
        return failed.getVisibility() == View.VISIBLE;
    }

    private void onStarted() {
        if (started) return;
        started = true;
        handler.removeCallbacks(giveUp);
        handler.removeCallbacks(offerPointer);
        handler.removeCallbacks(showUnreached);
        if (pointerOffered) leavePointer();
        loading.animate().alpha(0).setDuration(250).withEndAction(() -> loading.setVisibility(View.GONE)).start();
        status.setText("");
        controls.showsWaiting(true);
        // Say what is on, as every TV player does, then get out of the way.
        if (!panel.isOpen()) controls.showControlsOverlay(true);
        report(false);
    }

    // ── What the page says ───────────────────────────────────────────────────

    @Override
    public void onFilm(FilmState state) {
        if (page == null) return;
        film = state;
        if (!found && !started) {
            found = true;
            if (subtitlesOff && stage != null) stage.showTrack(-1);
            // Slow to begin is not the same as absent.
            if (source != null && !source.needsClick) {
                handler.removeCallbacks(giveUp);
                handler.postDelayed(giveUp, FOUND_TIMEOUT_MS);
            }
        }
        page.hear(state);
        if (state.started && !started) onStarted();
        if (state.ended && state.durationMs > SHORTEST_FILM_MS) onEnded();
    }

    @Override
    public void onFilmGone() {
        film = null;
        if (page != null) page.hear(null);
    }

    @Override
    public void onPageLost() {
        open(index, position(), source);
    }

    private void onEnded() {
        if (finishedItem) return;
        finishedItem = true;
        report(false);
        if (hasNext()) {
            panel.close();
            leavePointer();
            controls.hideControlsOverlay(true);
            ((TextView) findViewById(R.id.player_next_title)).setText(request.items.get(index + 1).label);
            next.setVisibility(View.VISIBLE);
            findViewById(R.id.player_next_now).requestFocus();
            nextIn = NEXT_IN_SECONDS;
            handler.removeCallbacks(countdown);
            handler.post(countdown);
        } else {
            finish();
        }
    }

    private final Runnable countdown = new Runnable() {
        @Override
        public void run() {
            if (next.getVisibility() != View.VISIBLE) return;
            if (nextIn <= 0) {
                openItem(index + 1);
                return;
            }
            nextWhen.setText("Next episode in " + nextIn);
            nextIn--;
            handler.postDelayed(this, 1000);
        }
    };

    private void hideNext() {
        handler.removeCallbacks(countdown);
        next.setVisibility(View.GONE);
    }

    // ── What Android asks of a source's page ─────────────────────────────────

    @Override
    public void setPlaying(boolean play) {
        if (stage == null) return;
        if (play) stage.play();
        else stage.pause();
    }

    @Override
    public void seekTo(long positionMs) {
        if (finishedItem) {
            finishedItem = false;
            hideNext();
        }
        if (stage != null) stage.seekTo(positionMs);
    }

    @Override
    public void openItem(int at) {
        if (at < 0 || at >= request.items.size() || at == index) return;
        report(false);
        open(at, 0, null);
    }

    // ── What the controls ask ────────────────────────────────────────────────

    @Override
    public Player player() {
        return player;
    }

    @Override
    public String title() {
        return request.title;
    }

    @Override
    public String label() {
        return item().label;
    }

    @Override
    public boolean hasPrevious() {
        return index > 0;
    }

    @Override
    public boolean hasNext() {
        return index < request.items.size() - 1;
    }

    @Override
    public boolean isSeries() {
        return request.items.size() > 1;
    }

    @Override
    public boolean hasPage() {
        return direct == null;
    }

    @Override
    public void previous() {
        if (hasPrevious() && position() < 5_000) openItem(index - 1);
        else player.seekTo(0);
    }

    @Override
    public void next() {
        if (hasNext()) openItem(index + 1);
    }

    @Override
    public void skip(int direction) {
        long to = Math.max(0, position() + direction * 10_000L);
        long length = duration();
        player.seekTo(length > 0 ? Math.min(to, Math.max(position(), length - 1_000)) : to);
    }

    @Override
    public void openSources() {
        List<PickPanel.Choice> list = new ArrayList<>();
        for (PlayRequest.Source s : item().sources) {
            boolean on = s == source;
            String note = on && started ? "Playing now" : tried.contains(s.id) && !started && !on ? "Didn't start" : "";
            list.add(new PickPanel.Choice(s.name, note, on, () -> {
                sourceChosen = true;
                if (on && started) {
                    closePanel();
                    return;
                }
                status.setText("");
                open(index, position(), s);
            }));
        }
        openPanel("Source", list);
    }

    @Override
    public void openEpisodes() {
        List<PickPanel.Choice> list = new ArrayList<>();
        for (int i = 0; i < request.items.size(); i++) {
            PlayRequest.Item item = request.items.get(i);
            int at = i;
            list.add(new PickPanel.Choice(item.label, item.note, i == index, () -> {
                closePanel();
                openItem(at);
            }));
        }
        openPanel("Episodes", list);
    }

    @Override
    public void openSubtitles() {
        if (direct != null) {
            openPanel("Subtitles", direct.subtitleChoices(this::closePanel));
            return;
        }
        // One line per language. A source may list dozens of versions of each.
        Map<String, List<FilmState.Track>> byName = new LinkedHashMap<>();
        FilmState.Track on = null;
        if (film != null) {
            for (FilmState.Track t : film.tracks) {
                String name = t.label.isEmpty() ? "Subtitles" : t.label;
                List<FilmState.Track> versions = byName.get(name);
                if (versions == null) byName.put(name, versions = new ArrayList<>());
                versions.add(t);
                if (t.on) on = t;
            }
        }
        FilmState.Track showing = on;
        List<PickPanel.Choice> list = new ArrayList<>();
        list.add(new PickPanel.Choice("Off", "", on == null, () -> pickTrack(null)));
        List<String> first = languages.isEmpty() ? namesOf(Locale.getDefault()) : languages;
        List<PickPanel.Choice> mine = new ArrayList<>();
        List<PickPanel.Choice> others = new ArrayList<>();
        for (Map.Entry<String, List<FilmState.Track>> entry : byName.entrySet()) {
            List<FilmState.Track> versions = entry.getValue();
            boolean chosen = showing != null && versions.contains(showing);
            FilmState.Track one = versions.get(0);
            PickPanel.Choice choice = new PickPanel.Choice(entry.getKey(),
                    versions.size() > 1 ? versions.size() + " versions" : "", chosen,
                    versions.size() > 1 ? () -> openVersions(entry.getKey(), versions, showing) : () -> pickTrack(one));
            boolean preferred = first.contains(one.language.toLowerCase(Locale.ROOT))
                    || first.contains(entry.getKey().toLowerCase(Locale.ROOT));
            (preferred ? mine : others).add(choice);
        }
        list.addAll(mine);
        list.addAll(others);
        if (byName.isEmpty()) {
            list.clear();
            list.add(new PickPanel.Choice("Open the source's own menu",
                    "This source keeps its subtitles there", false, this::openPageMenu));
        }
        openPanel("Subtitles", list);
    }

    private void openVersions(String language, List<FilmState.Track> versions, @Nullable FilmState.Track showing) {
        List<PickPanel.Choice> list = new ArrayList<>();
        for (int i = 0; i < versions.size(); i++) {
            FilmState.Track t = versions.get(i);
            list.add(new PickPanel.Choice(language + " " + (i + 1), "", t == showing, () -> pickTrack(t)));
        }
        openPanel(language, list);
    }

    private void pickTrack(@Nullable FilmState.Track track) {
        subtitlesOff = track == null;
        languages = new ArrayList<>();
        if (track != null) {
            if (!track.language.isEmpty()) languages.add(track.language.toLowerCase(Locale.ROOT));
            if (!track.label.isEmpty()) languages.add(track.label.toLowerCase(Locale.ROOT));
        }
        if (stage != null) stage.showTrack(track == null ? -1 : track.index);
        closePanel();
    }

    /** What sources call a language: "en", "eng" or "english". */
    private static List<String> namesOf(Locale locale) {
        List<String> names = new ArrayList<>();
        names.add(locale.getLanguage());
        try {
            names.add(locale.getISO3Language());
        } catch (java.util.MissingResourceException e) {
            // Not every language has one.
        }
        names.add(locale.getDisplayLanguage(Locale.ENGLISH).toLowerCase(Locale.ROOT));
        return names;
    }

    private void openPanel(String title, List<PickPanel.Choice> list) {
        controls.hideControlsOverlay(true);
        findViewById(R.id.player_controls).setVisibility(View.INVISIBLE);
        panel.open(title, list);
    }

    private void closePanel() {
        panel.close();
        findViewById(R.id.player_controls).setVisibility(View.VISIBLE);
        if (hasFailed()) findViewById(R.id.player_retry).requestFocus();
    }

    // ── The source's own page, by pointer ────────────────────────────────────

    @Override
    public void openPageMenu() {
        closePanel();
        pointerOffered = false;
        showPointer("Arrows move \u00b7 OK clicks \u00b7 Back returns to the film");
    }

    private final Runnable offerPointer = () -> {
        if (started || source == null || afterPanel(this.offerPointer)) return;
        pointerOffered = true;
        loading.setVisibility(View.GONE);
        showPointer("Press OK on the play button to start " + source.name + " \u00b7 Back for other sources");
    };

    private void showPointer(String hint) {
        controls.hideControlsOverlay(true);
        if (stage != null) stage.setCover(false);
        pointer.centre();
        pointer.setVisibility(View.VISIBLE);
        pointerHint.setText(hint);
        pointerHint.setVisibility(View.VISIBLE);
    }

    private boolean hasPointer() {
        return pointer.getVisibility() == View.VISIBLE;
    }

    private void leavePointer() {
        if (!hasPointer()) return;
        pointer.stop();
        pointer.setVisibility(View.GONE);
        pointerHint.setVisibility(View.GONE);
        pointerOffered = false;
        if (stage != null) stage.setCover(true);
    }

    @Override
    public void onPointerMoved(float x, float y) {
        if (stage != null) stage.hover(x, y);
    }

    @Override
    public void onPointerPressed(float x, float y) {
        if (stage != null) stage.tap(x, y);
    }

    // ── The remote ───────────────────────────────────────────────────────────

    /**
     * Android can take a new window to be worked by touch, and then uses up the
     * first press of OK or an arrow on finding out that it is not.
     */
    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        View root = getWindow().getDecorView();
        if (!hasFocus || !root.isInTouchMode()) return;
        View focused = getCurrentFocus();
        (focused == null ? root : focused).requestFocusFromTouch();
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (request == null || closed) return super.dispatchKeyEvent(event);
        int code = event.getKeyCode();
        boolean down = event.getAction() == KeyEvent.ACTION_DOWN;
        boolean back = code == KeyEvent.KEYCODE_BACK || code == KeyEvent.KEYCODE_ESCAPE;

        if (onMediaKey(event)) return true;

        if (hasPointer()) {
            if (back) {
                if (!down) {
                    boolean offered = pointerOffered;
                    leavePointer();
                    if (offered && !started) fail(source == null ? "" : source.name + " hasn't started.");
                }
                return true;
            }
            return pointer.onKey(event) || super.dispatchKeyEvent(event);
        }

        if (panel.isOpen()) {
            if (!back) return super.dispatchKeyEvent(event);
            if (!down) closePanel();
            return true;
        }

        if (next.getVisibility() == View.VISIBLE || !started) {
            if (back) {
                if (!down) finish();
                return true;
            }
            if (!hasFailed() && !started) {
                // Waiting: OK is the way out of a slow source.
                if (!down && isOk(code) && direct == null) openSources();
                return true;
            }
            View first = findViewById(hasFailed() ? R.id.player_retry : R.id.player_next_now);
            return onQuestionKey(event, first) || super.dispatchKeyEvent(event);
        }

        if (controls.isControlsOverlayVisible() && !skip.isOpen()) return super.dispatchKeyEvent(event);

        // Nothing but the film on screen.
        switch (code) {
            case KeyEvent.KEYCODE_DPAD_LEFT:
            case KeyEvent.KEYCODE_DPAD_RIGHT:
                if (down) pressSkip(code == KeyEvent.KEYCODE_DPAD_LEFT ? -1 : 1, event.getRepeatCount());
                return true;
            case KeyEvent.KEYCODE_DPAD_UP:
            case KeyEvent.KEYCODE_DPAD_DOWN:
            case KeyEvent.KEYCODE_MENU:
                if (down && event.getRepeatCount() == 0) {
                    commitSkip();
                    controls.showControlsOverlay(true);
                }
                return true;
            case KeyEvent.KEYCODE_DPAD_CENTER:
            case KeyEvent.KEYCODE_ENTER:
            case KeyEvent.KEYCODE_NUMPAD_ENTER:
                if (down && event.getRepeatCount() == 0) {
                    if (skip.isOpen()) {
                        commitSkip();
                    } else {
                        playOrPause();
                        controls.showControlsOverlay(true);
                    }
                }
                return true;
            default:
                if (!back) return super.dispatchKeyEvent(event);
                if (!down) finish();
                return true;
        }
    }

    /**
     * A question keeps the remote on its own row of buttons. The film's
     * controls are still there underneath, unseen, and Android's search for the
     * next thing to highlight would find them.
     */
    private static boolean onQuestionKey(KeyEvent event, View first) {
        ViewGroup buttons = (ViewGroup) first.getParent();
        View at = buttons.getFocusedChild();
        if (at == null) {
            if (event.getAction() == KeyEvent.ACTION_DOWN) first.requestFocus();
            return true;
        }
        switch (event.getKeyCode()) {
            case KeyEvent.KEYCODE_DPAD_LEFT:
            case KeyEvent.KEYCODE_DPAD_RIGHT:
                if (event.getAction() != KeyEvent.ACTION_DOWN) return true;
                int step = event.getKeyCode() == KeyEvent.KEYCODE_DPAD_LEFT ? -1 : 1;
                for (int i = buttons.indexOfChild(at) + step; i >= 0 && i < buttons.getChildCount(); i += step) {
                    if (buttons.getChildAt(i).getVisibility() == View.VISIBLE && buttons.getChildAt(i).requestFocus()) break;
                }
                return true;
            case KeyEvent.KEYCODE_DPAD_UP:
            case KeyEvent.KEYCODE_DPAD_DOWN:
                return true;
            default:
                return false;
        }
    }

    private static boolean isOk(int code) {
        return code == KeyEvent.KEYCODE_DPAD_CENTER || code == KeyEvent.KEYCODE_ENTER || code == KeyEvent.KEYCODE_NUMPAD_ENTER;
    }

    /** The play, pause and skip keys some remotes have, wherever the highlight is. */
    private boolean onMediaKey(KeyEvent event) {
        boolean first = event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0;
        boolean down = event.getAction() == KeyEvent.ACTION_DOWN;
        switch (event.getKeyCode()) {
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE:
            case KeyEvent.KEYCODE_HEADSETHOOK:
            case KeyEvent.KEYCODE_SPACE:
                if (first && started) {
                    playOrPause();
                    showControlsIfFree();
                }
                return true;
            case KeyEvent.KEYCODE_MEDIA_PLAY:
                if (first && started) player.play();
                return true;
            case KeyEvent.KEYCODE_MEDIA_PAUSE:
                if (first && started) {
                    player.pause();
                    showControlsIfFree();
                }
                return true;
            case KeyEvent.KEYCODE_MEDIA_STOP:
                if (first) finish();
                return true;
            case KeyEvent.KEYCODE_MEDIA_FAST_FORWARD:
            case KeyEvent.KEYCODE_MEDIA_SKIP_FORWARD:
                if (down && started) pressSkip(1, event.getRepeatCount());
                return true;
            case KeyEvent.KEYCODE_MEDIA_REWIND:
            case KeyEvent.KEYCODE_MEDIA_SKIP_BACKWARD:
                if (down && started) pressSkip(-1, event.getRepeatCount());
                return true;
            case KeyEvent.KEYCODE_MEDIA_NEXT:
                if (first) next();
                return true;
            case KeyEvent.KEYCODE_MEDIA_PREVIOUS:
                if (first) previous();
                return true;
            case KeyEvent.KEYCODE_CAPTIONS:
                if (first && started && !panel.isOpen()) openSubtitles();
                return true;
            default:
                return false;
        }
    }

    /** Goes by what the film is meant to be doing: one waiting for data is not moving, but OK should still pause it. */
    private void playOrPause() {
        if (player.getPlayWhenReady()) player.pause();
        else player.play();
    }

    private void showControlsIfFree() {
        if (!panel.isOpen() && !hasPointer() && next.getVisibility() != View.VISIBLE) controls.showControlsOverlay(true);
    }

    private final Runnable commitSkip = this::commitSkip;

    private void pressSkip(int direction, int repeat) {
        long length = duration();
        if (!skip.press(direction, repeat, position(), length, SystemClock.uptimeMillis())) return;
        controls.hideControlsOverlay(false);
        skipBar.setVisibility(View.VISIBLE);
        skipAmount.setText(skip.amount());
        skipTime.setText(SkipPlan.clock(skip.target()) + (length > 0 ? " / " + SkipPlan.clock(length) : ""));
        skipProgress.setProgress(length > 0 ? (int) (skip.target() * 10_000 / length) : 0);
        handler.removeCallbacks(commitSkip);
        handler.removeCallbacks(hideSkip);
        handler.postDelayed(commitSkip, SkipPlan.COMMIT_AFTER_MS);
    }

    private void commitSkip() {
        handler.removeCallbacks(commitSkip);
        if (!skip.isOpen()) return;
        player.seekTo(skip.finish());
        handler.removeCallbacks(hideSkip);
        handler.postDelayed(hideSkip, 900);
    }

    private final Runnable hideSkip = () -> {
        if (!skip.isOpen()) skipBar.setVisibility(View.GONE);
    };

    // ── The art behind the title while a film loads ──────────────────────────

    private void showArt() {
        if (request.art.isEmpty()) return;
        ImageView art = findViewById(R.id.player_art);
        new Thread(() -> {
            HttpURLConnection connection = null;
            try {
                connection = (HttpURLConnection) new URL(request.art).openConnection();
                connection.setConnectTimeout(8000);
                connection.setReadTimeout(8000);
                Bitmap picture;
                try (InputStream in = connection.getInputStream()) {
                    picture = BitmapFactory.decodeStream(in);
                }
                if (picture == null) return;
                handler.post(() -> {
                    if (closed) return;
                    art.setImageBitmap(picture);
                    art.animate().alpha(0.28f).setDuration(300).start();
                });
            } catch (Exception e) {
                // Black is a perfectly good background.
            } finally {
                if (connection != null) connection.disconnect();
            }
        }, "movway-art").start();
    }
}
