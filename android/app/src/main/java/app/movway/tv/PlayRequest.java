package app.movway.tv;

import androidx.annotation.Nullable;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/** What the web layer asks to be played: a title, its parts, and where each can be found. */
final class PlayRequest {
    /** A site whose player can show the film, addressed for one particular part. */
    static final class Source {
        final String id;
        final String name;
        final String url;
        /** The query parameter this source takes a start position in, or empty. */
        final String startParam;
        /** `sandbox` tokens for its frame, or empty to leave the frame unsandboxed. */
        final String sandbox;
        /** Whether the app may turn to it by itself when another does not start. */
        final boolean auto;
        /** Whether its page waits for a click before it does anything. */
        final boolean needsClick;
        /** Whether the film is not in its own page but in another site's, framed by it. */
        final boolean nested;

        Source(JSONObject o) {
            id = o.optString("id");
            name = o.optString("name", id);
            url = o.optString("url");
            startParam = o.optString("startParam");
            sandbox = o.optString("sandbox");
            auto = o.optBoolean("auto", true);
            needsClick = o.optBoolean("needsClick", false);
            nested = o.optBoolean("nested", false);
        }

        String urlFrom(long positionMs) {
            long seconds = positionMs / 1000;
            if (startParam.isEmpty() || seconds < 5) return url;
            return url + (url.contains("?") ? "&" : "?") + startParam + "=" + seconds;
        }
    }

    /** A film, or one episode. */
    static final class Item {
        /** Under the title, and in the episode list: "S1 E3 · Past and Present". */
        final String label;
        final String note;
        final List<Source> sources = new ArrayList<>();

        Item(JSONObject o) {
            label = o.optString("label");
            note = o.optString("note");
            JSONArray list = o.optJSONArray("sources");
            for (int i = 0; list != null && i < list.length(); i++) {
                JSONObject s = list.optJSONObject(i);
                if (s != null) sources.add(new Source(s));
            }
        }

        @Nullable
        Source source(String id) {
            for (Source s : sources) if (s.id.equals(id)) return s;
            return null;
        }
    }

    /** A stream the viewer's own backend handed over, played directly. */
    static final class Stream {
        final String url;
        final String type;

        Stream(JSONObject o) {
            url = o.optString("url");
            type = o.optString("type");
        }
    }

    static final class Subtitle {
        final String url;
        final String label;
        final String format;

        Subtitle(JSONObject o) {
            url = o.optString("url");
            label = o.optString("label", "Subtitles");
            format = o.optString("format", "vtt");
        }
    }

    final String title;
    final String art;
    final List<Item> items = new ArrayList<>();
    final int index;
    final long positionMs;
    final String sourceId;
    /** Whether the viewer chose that source; the app then does not leave it on its own. */
    final boolean sourceChosen;
    /** The viewer's subtitle language, by every name it may go by. */
    final List<String> languages = new ArrayList<>();
    final List<Stream> streams = new ArrayList<>();
    final List<Subtitle> subtitles = new ArrayList<>();

    PlayRequest(JSObject o) throws JSONException {
        title = o.optString("title");
        art = o.optString("art");
        JSONArray list = o.getJSONArray("items");
        for (int i = 0; i < list.length(); i++) items.add(new Item(list.getJSONObject(i)));
        if (items.isEmpty()) throw new JSONException("nothing to play");
        index = Math.max(0, Math.min(o.optInt("index"), items.size() - 1));
        positionMs = Math.max(0, o.optLong("positionMs"));
        sourceId = o.optString("source");
        sourceChosen = o.optBoolean("sourceChosen");
        JSONArray names = o.optJSONArray("languages");
        for (int i = 0; names != null && i < names.length(); i++) languages.add(names.optString(i));
        JSONArray s = o.optJSONArray("streams");
        for (int i = 0; s != null && i < s.length(); i++) streams.add(new Stream(s.getJSONObject(i)));
        JSONArray t = o.optJSONArray("subtitles");
        for (int i = 0; t != null && i < t.length(); i++) subtitles.add(new Subtitle(t.getJSONObject(i)));
    }

    /** True when the app has the stream itself, and no source's page is involved. */
    boolean isDirect() {
        return !streams.isEmpty();
    }

    /** Where to look first for this part, given what was asked for. */
    static Source first(Item item, String preferred) {
        Source s = item.source(preferred);
        return s != null ? s : item.sources.isEmpty() ? null : item.sources.get(0);
    }

    static JSArray toArray(List<String> list) {
        JSArray out = new JSArray();
        for (String s : list) out.put(s);
        return out;
    }
}
