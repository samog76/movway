package app.movway.tv;

import android.content.Context;
import android.net.Uri;
import android.view.ViewGroup;
import android.widget.FrameLayout;

import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.Player;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.Tracks;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.ui.PlayerView;

import java.util.ArrayList;
import java.util.List;

/** A stream from the viewer's own backend, played by Media3 with no page involved. */
@UnstableApi
final class DirectPlayer {
    private final PlayRequest request;
    private final ExoPlayer player;
    private int stream;

    DirectPlayer(Context context, FrameLayout holder, PlayRequest request) {
        this.request = request;
        player = new ExoPlayer.Builder(context)
                .setAudioAttributes(new AudioAttributes.Builder()
                        .setUsage(C.USAGE_MEDIA)
                        .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
                        .build(), true)
                .setHandleAudioBecomingNoisy(true)
                .setSeekBackIncrementMs(10_000)
                .setSeekForwardIncrementMs(10_000)
                .build();
        PlayerView view = new PlayerView(context);
        view.setUseController(false);
        view.setFocusable(false);
        view.setPlayer(player);
        holder.addView(view, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    Player player() {
        return player;
    }

    void open(long positionMs) {
        List<MediaItem.SubtitleConfiguration> subtitles = new ArrayList<>();
        for (PlayRequest.Subtitle s : request.subtitles) {
            subtitles.add(new MediaItem.SubtitleConfiguration.Builder(Uri.parse(s.url))
                    .setMimeType(subtitleType(s.format))
                    .setLabel(s.label)
                    .build());
        }
        PlayRequest.Stream from = request.streams.get(stream);
        MediaMetadata.Builder about = new MediaMetadata.Builder()
                .setTitle(request.title)
                .setArtist(request.items.get(request.index).label)
                .setMediaType(MediaMetadata.MEDIA_TYPE_VIDEO);
        if (!request.art.isEmpty()) about.setArtworkUri(Uri.parse(request.art));
        player.setMediaItem(new MediaItem.Builder()
                .setUri(from.url)
                .setMimeType("hls".equals(from.type) ? MimeTypes.APPLICATION_M3U8 : null)
                .setMediaMetadata(about.build())
                .setSubtitleConfigurations(subtitles)
                .build(), positionMs);
        player.setPlayWhenReady(true);
        player.prepare();
    }

    /** @return false once every stream offered has refused to play. */
    boolean tryNextStream() {
        if (stream + 1 >= request.streams.size()) return false;
        long at = player.getCurrentPosition();
        stream++;
        open(at);
        return true;
    }

    List<PickPanel.Choice> subtitleChoices(Runnable done) {
        List<PickPanel.Choice> list = new ArrayList<>();
        boolean any = false;
        for (Tracks.Group group : player.getCurrentTracks().getGroups()) {
            if (group.getType() != C.TRACK_TYPE_TEXT) continue;
            for (int i = 0; i < group.length; i++) {
                Format format = group.getTrackFormat(i);
                boolean on = group.isTrackSelected(i);
                any |= on;
                int track = i;
                String name = format.label != null ? format.label : format.language != null ? format.language : "Subtitles";
                list.add(new PickPanel.Choice(name, "", on, () -> {
                    player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon()
                            .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
                            .setOverrideForType(new TrackSelectionOverride(group.getMediaTrackGroup(), track))
                            .build());
                    done.run();
                }));
            }
        }
        list.add(0, new PickPanel.Choice("Off", "", !any, () -> {
            player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon()
                    .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
                    .build());
            done.run();
        }));
        return list;
    }

    void release() {
        player.release();
    }

    private static String subtitleType(String format) {
        switch (format) {
            case "srt":
                return MimeTypes.APPLICATION_SUBRIP;
            case "ass":
            case "ssa":
                return MimeTypes.TEXT_SSA;
            default:
                return MimeTypes.TEXT_VTT;
        }
    }
}
