package app.movway.tv;

import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.leanback.widget.VerticalGridView;
import androidx.recyclerview.widget.RecyclerView;

import java.util.ArrayList;
import java.util.List;

/** The list at the side of the film: sources, subtitles, episodes. */
final class PickPanel {
    static final class Choice {
        final String label;
        final String note;
        final boolean chosen;
        final Runnable pick;

        Choice(String label, String note, boolean chosen, Runnable pick) {
            this.label = label;
            this.note = note;
            this.chosen = chosen;
            this.pick = pick;
        }
    }

    private final View panel;
    private final TextView title;
    private final VerticalGridView list;
    private final List<Choice> choices = new ArrayList<>();

    PickPanel(View root) {
        panel = root.findViewById(R.id.player_panel);
        title = root.findViewById(R.id.player_panel_title);
        list = root.findViewById(R.id.player_panel_list);
        list.setAdapter(new Adapter());
        list.setItemAnimator(null);
        // The highlight rests a third of the way down and the list moves under it.
        list.setWindowAlignment(VerticalGridView.WINDOW_ALIGN_BOTH_EDGE);
        list.setWindowAlignmentOffsetPercent(35);
    }

    boolean isOpen() {
        return panel.getVisibility() == View.VISIBLE;
    }

    void open(String name, List<Choice> items) {
        title.setText(name);
        choices.clear();
        choices.addAll(items);
        RecyclerView.Adapter<?> adapter = list.getAdapter();
        if (adapter != null) adapter.notifyDataSetChanged();
        int at = 0;
        for (int i = 0; i < items.size(); i++) if (items.get(i).chosen) at = i;
        if (!isOpen()) {
            panel.setVisibility(View.VISIBLE);
            panel.setTranslationX(panel.getResources().getDisplayMetrics().density * 60);
            panel.setAlpha(0);
            panel.animate().translationX(0).alpha(1).setDuration(180).start();
        }
        list.setSelectedPosition(at);
        list.requestFocus();
    }

    void close() {
        panel.setVisibility(View.GONE);
    }

    private final class Adapter extends RecyclerView.Adapter<Row> {
        @NonNull
        @Override
        public Row onCreateViewHolder(@NonNull ViewGroup parent, int type) {
            return new Row(LayoutInflater.from(parent.getContext()).inflate(R.layout.player_choice, parent, false));
        }

        @Override
        public void onBindViewHolder(@NonNull Row row, int position) {
            Choice choice = choices.get(position);
            row.label.setText(choice.label);
            row.note.setText(choice.note);
            row.note.setVisibility(choice.note.isEmpty() ? View.GONE : View.VISIBLE);
            row.check.setVisibility(choice.chosen ? View.VISIBLE : View.INVISIBLE);
            row.itemView.setOnClickListener(v -> choice.pick.run());
        }

        @Override
        public int getItemCount() {
            return choices.size();
        }
    }

    private static final class Row extends RecyclerView.ViewHolder {
        final TextView label;
        final TextView note;
        final View check;

        Row(View view) {
            super(view);
            label = view.findViewById(R.id.choice_label);
            note = view.findViewById(R.id.choice_note);
            check = view.findViewById(R.id.choice_check);
        }
    }
}
