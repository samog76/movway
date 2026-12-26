package app.movway.tv;

import android.content.Context;
import android.graphics.drawable.Drawable;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewTreeObserver;
import android.widget.FrameLayout;
import android.widget.TextView;

import androidx.annotation.DrawableRes;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.core.content.ContextCompat;
import androidx.leanback.app.PlaybackSupportFragment;
import androidx.leanback.app.PlaybackSupportFragmentGlueHost;
import androidx.leanback.media.PlaybackTransportControlGlue;
import androidx.leanback.widget.Action;
import androidx.leanback.widget.ArrayObjectAdapter;
import androidx.leanback.widget.PlaybackControlsRow;
import androidx.leanback.widget.PlaybackSeekDataProvider;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.ui.leanback.LeanbackPlayerAdapter;

/**
 * Android TV's own playback controls: the row of buttons, the seek bar the
 * remote can scrub along, and the title above them.
 */
@UnstableApi
public final class ControlsFragment extends PlaybackSupportFragment {
    /** What the buttons beyond play and pause ask the player screen to do. */
    interface Host {
        Player player();

        String title();

        String label();

        boolean hasPrevious();

        boolean hasNext();

        boolean isSeries();

        boolean hasPage();

        void previous();

        void next();

        void skip(int direction);

        void openSubtitles();

        void openSources();

        void openEpisodes();

        void openPageMenu();
    }

    private Glue glue;
    /** The name of the button under the highlight; the buttons themselves are only pictures. */
    @Nullable private TextView buttonName;
    private final ViewTreeObserver.OnGlobalFocusChangeListener onFocus = (from, to) -> nameButton(to);

    @Override
    public void onViewCreated(@NonNull View view, @Nullable Bundle state) {
        super.onViewCreated(view, state);
        // Dark at the foot of the screen, where the controls are, and clear above.
        View shade = view.findViewById(androidx.leanback.R.id.playback_fragment_background);
        setBackgroundType(BG_NONE);
        shade.setBackground(ContextCompat.getDrawable(requireContext(), R.drawable.player_controls_shade));
        shade.getBackground().mutate().setAlpha(0);
        buttonName = addButtonName((ViewGroup) view);
        view.getViewTreeObserver().addOnGlobalFocusChangeListener(onFocus);
        Host host = (Host) requireActivity();
        glue = new Glue(requireContext(), host);
        glue.onPlayPause = () -> nameButton(view.findFocus());
        glue.setHost(new PlaybackSupportFragmentGlueHost(this));
        glue.setSeekProvider(new EveryTenSeconds(host));
        glue.setSeekEnabled(true);
        refresh();
        hideControlsOverlay(false);
        showsWaiting(false);
    }

    @Override
    public void onDestroyView() {
        View view = getView();
        if (view != null) view.getViewTreeObserver().removeOnGlobalFocusChangeListener(onFocus);
        buttonName = null;
        super.onDestroyView();
    }

    @Override
    public void showControlsOverlay(boolean runAnimation) {
        boolean appearing = !isControlsOverlayVisible();
        super.showControlsOverlay(runAnimation);
        if (appearing) takeHighlight();
    }

    @Override
    public void hideControlsOverlay(boolean runAnimation) {
        super.hideControlsOverlay(runAnimation);
        if (buttonName != null) buttonName.setText("");
    }

    /**
     * Start on the seek bar, as Android TV's players do: left and right move
     * through the film, OK pauses it, and up from there is play and pause.
     */
    private void takeHighlight() {
        View view = getView();
        View bar = view == null ? null : view.findViewById(androidx.leanback.R.id.playback_progress);
        if (bar == null) return;
        // It grows a handle of its own when it has the highlight.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) bar.setDefaultFocusHighlightEnabled(false);
        ViewGroup buttons = buttonsIn(view, androidx.leanback.R.id.controls_dock);
        int playPause = glue == null ? -1 : glue.playPauseAt();
        if (buttons != null && playPause >= 0 && playPause < buttons.getChildCount()) {
            buttons.getChildAt(playPause).requestFocus();
        }
        bar.setFocusableInTouchMode(true); // a box with an air mouse may be in touch mode
        bar.requestFocus();
    }

    @Nullable
    private static ViewGroup buttonsIn(View view, int dock) {
        View row = view.findViewById(dock);
        View bar = row == null ? null : row.findViewById(androidx.leanback.R.id.control_bar);
        return bar instanceof ViewGroup ? (ViewGroup) bar : null;
    }

    private void nameButton(@Nullable View focused) {
        View view = getView();
        if (view == null || buttonName == null || glue == null) return;
        String name = "";
        if (focused != null && isControlsOverlayVisible()) {
            for (int dock : new int[] { androidx.leanback.R.id.controls_dock, androidx.leanback.R.id.secondary_controls_dock }) {
                ViewGroup buttons = buttonsIn(view, dock);
                for (int i = 0; buttons != null && i < buttons.getChildCount(); i++) {
                    if (!buttons.getChildAt(i).hasFocus()) continue;
                    name = glue.nameAt(dock == androidx.leanback.R.id.controls_dock, i);
                    focused.setContentDescription(name);
                }
            }
        }
        buttonName.setText(name);
    }

    private TextView addButtonName(ViewGroup view) {
        float dp = getResources().getDisplayMetrics().density;
        TextView text = new TextView(requireContext());
        text.setTextColor(0xFFFFFFFF);
        text.setTextSize(15);
        FrameLayout.LayoutParams at = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM | Gravity.START);
        at.leftMargin = (int) (56 * dp);
        at.bottomMargin = (int) (40 * dp);
        view.addView(text, at);
        return text;
    }

    /**
     * Leanback turns a ring whenever the film waits for data. Before it has
     * begun the loading screen has one of its own, and two would overlap.
     */
    void showsWaiting(boolean yes) {
        if (yes) {
            getProgressBarManager().enableProgressBar();
        } else {
            getProgressBarManager().hide();
            getProgressBarManager().disableProgressBar();
        }
    }

    /** The title, or which buttons there are, may have changed. */
    void refresh() {
        if (glue == null) return;
        Host host = glue.host;
        glue.setTitle(host.title());
        glue.setSubtitle(host.label());
        glue.arrange();
    }

    /**
     * Scrubbing moves in tens of seconds and asks the film to follow once, on
     * OK. Without positions of our own the bar would seek on every press.
     */
    private static final class EveryTenSeconds extends PlaybackSeekDataProvider {
        private final Host host;

        EveryTenSeconds(Host host) {
            this.host = host;
        }

        @Override
        public long[] getSeekPositions() {
            long length = host.player().getDuration();
            if (length <= 0) return new long[0];
            long[] at = new long[(int) (length / 10_000) + 1];
            for (int i = 0; i < at.length; i++) at[i] = i * 10_000L;
            return at;
        }
    }

    private static final class Glue extends PlaybackTransportControlGlue<LeanbackPlayerAdapter> {
        final Host host;
        private final Action previous;
        private final Action back;
        private final Action forward;
        private final Action next;
        private final Action subtitles;
        private final Action sources;
        private final Action episodes;
        private final Action pageMenu;
        @Nullable private Action playPause;
        @Nullable Runnable onPlayPause;
        @Nullable private ArrayObjectAdapter primary;
        @Nullable private ArrayObjectAdapter secondary;

        Glue(Context context, Host host) {
            super(context, new LeanbackPlayerAdapter(context, host.player(), 250));
            this.host = host;
            previous = new PlaybackControlsRow.SkipPreviousAction(context);
            previous.setLabel1("Previous episode");
            next = new PlaybackControlsRow.SkipNextAction(context);
            next.setLabel1("Next episode");
            back = button(101, "Back 10 seconds", R.drawable.ic_player_back_10);
            forward = button(102, "Forward 10 seconds", R.drawable.ic_player_forward_10);
            subtitles = button(103, "Subtitles", R.drawable.ic_player_subtitles);
            sources = button(104, "Source", R.drawable.ic_player_source);
            episodes = button(105, "Episodes", R.drawable.ic_player_episodes);
            pageMenu = button(106, "Source's own menu", R.drawable.ic_player_pointer);
        }

        private Action button(long id, String label, @DrawableRes int icon) {
            Drawable drawable = ContextCompat.getDrawable(getContext(), icon);
            return new Action(id, label, null, drawable);
        }

        @Override
        protected void onCreatePrimaryActions(ArrayObjectAdapter adapter) {
            super.onCreatePrimaryActions(adapter);
            primary = adapter;
            playPause = (Action) adapter.get(0);
            arrange();
        }

        @Override
        protected void onCreateSecondaryActions(ArrayObjectAdapter adapter) {
            super.onCreateSecondaryActions(adapter);
            secondary = adapter;
            arrange();
        }

        int playPauseAt() {
            return primary == null || playPause == null ? -1 : primary.indexOf(playPause);
        }

        String nameAt(boolean inPrimary, int at) {
            ArrayObjectAdapter row = inPrimary ? primary : secondary;
            Object action = row != null && at < row.size() ? row.get(at) : null;
            if (action == null) return "";
            if (action == playPause) return isPlaying() ? "Pause" : "Play";
            CharSequence label = ((Action) action).getLabel1();
            return label == null ? "" : label.toString();
        }

        void arrange() {
            if (primary != null && playPause != null) {
                ArrayObjectAdapter wanted = new ArrayObjectAdapter();
                if (host.isSeries()) wanted.add(previous);
                wanted.add(back);
                wanted.add(playPause);
                wanted.add(forward);
                if (host.isSeries()) wanted.add(next);
                match(primary, wanted);
            }
            if (secondary != null) {
                ArrayObjectAdapter wanted = new ArrayObjectAdapter();
                wanted.add(subtitles);
                if (host.isSeries()) wanted.add(episodes);
                if (host.hasPage()) {
                    wanted.add(sources);
                    wanted.add(pageMenu);
                }
                match(secondary, wanted);
            }
        }

        /** Rebuilding the row drops the highlight, so only do it for a real difference. */
        private static void match(ArrayObjectAdapter row, ArrayObjectAdapter wanted) {
            boolean same = row.size() == wanted.size();
            for (int i = 0; same && i < row.size(); i++) same = row.get(i) == wanted.get(i);
            if (same) return;
            row.clear();
            for (int i = 0; i < wanted.size(); i++) row.add(wanted.get(i));
        }

        @Override
        public void onActionClicked(Action action) {
            if (action == previous) host.previous();
            else if (action == next) host.next();
            else if (action == back) host.skip(-1);
            else if (action == forward) host.skip(1);
            else if (action == subtitles) host.openSubtitles();
            else if (action == sources) host.openSources();
            else if (action == episodes) host.openEpisodes();
            else if (action == pageMenu) host.openPageMenu();
            else super.onActionClicked(action);
        }

        @Override
        protected void onPlayStateChanged() {
            super.onPlayStateChanged();
            // The button's name changes under the highlight.
            if (onPlayPause != null) onPlayPause.run();
        }

        @Override
        public void previous() {
            host.previous();
        }

        @Override
        public void next() {
            host.next();
        }
    }
}
