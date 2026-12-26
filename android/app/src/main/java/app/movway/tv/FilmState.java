package app.movway.tv;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * What the page says its video is doing (see res/raw/player_bridge.js).
 *
 * It comes from a third party's page, so nothing in it is trusted beyond being
 * a number to draw or a name to list.
 */
final class FilmState {
    static final class Track {
        final int index;
        final String label;
        final String language;
        final boolean on;

        Track(JSONObject o) {
            index = o.optInt("i", -1);
            String name = o.optString("label", "Subtitles").trim();
            label = name.length() > 60 ? name.substring(0, 60) : name;
            language = o.optString("lang");
            on = o.optBoolean("on");
        }
    }

    final boolean playing;
    final boolean waiting;
    final boolean ended;
    final boolean started;
    final boolean failed;
    final long positionMs;
    /** Below zero until the page knows. */
    final long durationMs;
    final long bufferedMs;
    final List<Track> tracks = new ArrayList<>();

    FilmState(JSONObject o) {
        playing = o.optBoolean("playing");
        waiting = o.optBoolean("waiting");
        ended = o.optBoolean("ended");
        started = o.optBoolean("started");
        failed = o.optInt("failed") != 0;
        positionMs = Math.max(0, o.optLong("position"));
        long length = o.optLong("duration", -1);
        durationMs = length > 0 ? length : -1;
        bufferedMs = Math.max(positionMs, o.optLong("buffered"));
        JSONArray list = o.optJSONArray("tracks");
        for (int i = 0; list != null && i < Math.min(list.length(), 500); i++) {
            JSONObject t = list.optJSONObject(i);
            if (t != null) tracks.add(new Track(t));
        }
    }
}
