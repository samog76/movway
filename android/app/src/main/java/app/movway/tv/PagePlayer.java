package app.movway.tv;

import android.net.Uri;
import android.os.Looper;
import android.os.SystemClock;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.Player;
import androidx.media3.common.SimpleBasePlayer;
import androidx.media3.common.util.UnstableApi;

import com.google.common.util.concurrent.Futures;
import com.google.common.util.concurrent.ListenableFuture;

import java.util.ArrayList;
import java.util.List;

/**
 * Presents the video inside a source's page as an ordinary Android player.
 *
 * Android TV's controls, the media keys on the remote, the "now playing" card
 * and the Assistant all speak to a Media3 {@link Player}. This is that player:
 * it draws nothing and decodes nothing, it passes requests to the page and
 * repeats what the page answers.
 */
@UnstableApi
final class PagePlayer extends SimpleBasePlayer {
    interface Driver {
        void setPlaying(boolean play);

        void seekTo(long positionMs);

        /** Move to another part of the queue. */
        void openItem(int index);
    }

    private static final Commands COMMANDS = new Commands.Builder()
            .addAll(
                    COMMAND_PLAY_PAUSE,
                    COMMAND_STOP,
                    COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM,
                    COMMAND_SEEK_TO_DEFAULT_POSITION,
                    COMMAND_SEEK_TO_MEDIA_ITEM,
                    COMMAND_SEEK_TO_PREVIOUS,
                    COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM,
                    COMMAND_SEEK_TO_NEXT,
                    COMMAND_SEEK_TO_NEXT_MEDIA_ITEM,
                    COMMAND_SEEK_BACK,
                    COMMAND_SEEK_FORWARD,
                    COMMAND_GET_CURRENT_MEDIA_ITEM,
                    COMMAND_GET_METADATA,
                    COMMAND_GET_TIMELINE,
                    COMMAND_RELEASE)
            .build();

    /** How long the page may take to act before its own word is taken again. */
    private static final long SETTLE_MS = 4000;

    private final Driver driver;
    private final List<MediaItemData> parts = new ArrayList<>();
    private final PlayRequest request;

    private int index;
    private boolean wantPlaying = true;
    private long askedAt;
    private long seekTarget = C.TIME_UNSET;
    private long seekAt;
    private long resumeMs;
    @Nullable private FilmState film;
    private boolean over;

    PagePlayer(PlayRequest request, Driver driver) {
        super(Looper.getMainLooper());
        this.request = request;
        this.driver = driver;
        this.index = request.index;
        for (int i = 0; i < request.items.size(); i++) parts.add(part(i, C.TIME_UNSET));
    }

    private MediaItemData part(int i, long durationMs) {
        PlayRequest.Item item = request.items.get(i);
        MediaMetadata.Builder about = new MediaMetadata.Builder()
                .setTitle(request.title)
                .setArtist(item.label)
                .setMediaType(MediaMetadata.MEDIA_TYPE_VIDEO);
        if (!request.art.isEmpty()) about.setArtworkUri(Uri.parse(request.art));
        return new MediaItemData.Builder("part-" + i)
                .setMediaItem(new MediaItem.Builder().setMediaId("part-" + i).setMediaMetadata(about.build()).build())
                .setDurationUs(durationMs > 0 ? durationMs * 1000 : C.TIME_UNSET)
                .setIsSeekable(durationMs > 0)
                .build();
    }

    // ── What the page says ───────────────────────────────────────────────────

    /** A new part, or another source for this one: loading, about to resume. */
    void opening(int index, long positionMs) {
        this.index = index;
        resumeMs = positionMs;
        wantPlaying = true;
        askedAt = 0;
        seekTarget = C.TIME_UNSET;
        film = null;
        over = false;
        parts.set(index, part(index, C.TIME_UNSET));
        invalidateState();
    }

    void hear(@Nullable FilmState state) {
        if (state == null) {
            if (film != null) resumeMs = film.positionMs;
            film = null;
            invalidateState();
            return;
        }
        long now = SystemClock.elapsedRealtime();
        if (film == null || film.durationMs != state.durationMs) parts.set(index, part(index, state.durationMs));
        film = state;
        over = state.ended;
        if (seekTarget != C.TIME_UNSET
                && (now - seekAt > SETTLE_MS || (now - seekAt > 400 && Math.abs(state.positionMs - seekTarget) < 4000))) {
            seekTarget = C.TIME_UNSET;
        }
        // The page may start or stop by itself, from its own menu for one.
        if (state.started && now - askedAt > 1500) wantPlaying = state.playing || (state.waiting && wantPlaying);
        invalidateState();
    }

    long position() {
        if (seekTarget != C.TIME_UNSET) return seekTarget;
        return film != null && film.started ? film.positionMs : resumeMs;
    }

    long duration() {
        return film != null ? film.durationMs : -1;
    }

    // ── What Android asks ────────────────────────────────────────────────────

    @NonNull
    @Override
    protected State getState() {
        boolean ready = film != null && film.started;
        boolean busy = !ready || film.waiting || seekTarget != C.TIME_UNSET;
        boolean moving = ready && film.playing && !busy && wantPlaying;
        long at = position();
        return new State.Builder()
                .setAvailableCommands(COMMANDS)
                .setPlaylist(parts)
                .setCurrentMediaItemIndex(index)
                .setPlaybackState(over ? Player.STATE_ENDED : busy ? Player.STATE_BUFFERING : Player.STATE_READY)
                .setPlayWhenReady(wantPlaying, PLAY_WHEN_READY_CHANGE_REASON_USER_REQUEST)
                .setContentPositionMs(moving ? PositionSupplier.getExtrapolating(at, 1f) : PositionSupplier.getConstant(at))
                .setContentBufferedPositionMs(PositionSupplier.getConstant(film != null ? Math.max(at, film.bufferedMs) : at))
                .setSeekBackIncrementMs(10_000)
                .setSeekForwardIncrementMs(10_000)
                .setMaxSeekToPreviousPositionMs(5_000)
                .build();
    }

    @NonNull
    @Override
    protected ListenableFuture<?> handleSetPlayWhenReady(boolean play) {
        wantPlaying = play;
        askedAt = SystemClock.elapsedRealtime();
        driver.setPlaying(play);
        return Futures.immediateVoidFuture();
    }

    @NonNull
    @Override
    protected ListenableFuture<?> handleSeek(int toIndex, long positionMs, int command) {
        if (toIndex != C.INDEX_UNSET && toIndex != index) {
            driver.openItem(toIndex);
            return Futures.immediateVoidFuture();
        }
        long to = positionMs == C.TIME_UNSET ? 0 : Math.max(0, positionMs);
        long length = duration();
        if (length > 0) to = Math.min(to, length - 1000);
        over = false;
        seekTarget = to;
        seekAt = SystemClock.elapsedRealtime();
        driver.seekTo(to);
        return Futures.immediateVoidFuture();
    }

    @NonNull
    @Override
    protected ListenableFuture<?> handleStop() {
        wantPlaying = false;
        driver.setPlaying(false);
        return Futures.immediateVoidFuture();
    }

    @NonNull
    @Override
    protected ListenableFuture<?> handleRelease() {
        return Futures.immediateVoidFuture();
    }
}
