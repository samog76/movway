package app.movway.tv;

/**
 * Left and right while a film plays: how far each press goes, and where a run
 * of presses has got to. The film itself moves once, when the presses stop;
 * asking a source to seek twenty times a second only makes it stall.
 *
 * Plain Java, free of Android types, so it can be unit-tested on the JVM.
 */
final class SkipPlan {
    /** A held key is followed no faster than this. */
    static final long HELD_EVERY_MS = 130;
    /** How long after the last press the film goes there. */
    static final long COMMIT_AFTER_MS = 450;

    private long from;
    private long target = -1;
    private long lastStepAt;

    boolean isOpen() {
        return target >= 0;
    }

    /** Seconds per press: ten at first, longer once a key is clearly being held. */
    static long stepMs(int repeat) {
        if (repeat < 12) return 10_000;
        if (repeat < 40) return 30_000;
        return 60_000;
    }

    /**
     * @param position where the film is, used only by the first press of a run
     * @param duration of the film, or below zero when not known
     * @return whether the target moved
     */
    boolean press(int direction, int repeat, long position, long duration, long now) {
        if (repeat > 0 && now - lastStepAt < HELD_EVERY_MS) return false;
        lastStepAt = now;
        if (target < 0) {
            from = Math.max(0, position);
            target = from;
        }
        long to = target + direction * stepMs(repeat);
        // Forward stops short of the end, but never behind where it already is.
        if (duration > 0 && direction > 0) to = Math.min(to, Math.max(target, duration - 5_000));
        target = Math.max(0, to);
        return true;
    }

    long target() {
        return target;
    }

    /** From where the run began: "+30 s", "−1 min 20 s". */
    String amount() {
        long seconds = Math.round((target - from) / 1000.0);
        String sign = seconds < 0 ? "\u2212" : "+";
        long s = Math.abs(seconds);
        if (s < 60) return sign + s + " s";
        return sign + s / 60 + " min" + (s % 60 == 0 ? "" : " " + s % 60 + " s");
    }

    long finish() {
        long to = target;
        target = -1;
        return to;
    }

    /** 1:02:09, or 2:09 for something short. */
    static String clock(long ms) {
        long s = Math.max(0, ms) / 1000;
        String tail = String.format(java.util.Locale.ROOT, s >= 3600 ? "%02d:%02d" : "%d:%02d", s / 60 % 60, s % 60);
        return s >= 3600 ? s / 3600 + ":" + tail : tail;
    }
}
