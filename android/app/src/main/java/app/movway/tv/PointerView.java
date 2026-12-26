package app.movway.tv;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.util.AttributeSet;
import android.view.Choreographer;
import android.view.KeyEvent;
import android.view.View;

import androidx.annotation.Nullable;

/**
 * A pointer moved by the remote's arrows, for the parts of a source's page only
 * a mouse can reach. It speeds up the longer an arrow is held.
 */
public final class PointerView extends View implements Choreographer.FrameCallback {
    interface Listener {
        void onPointerMoved(float x, float y);

        void onPointerPressed(float x, float y);
    }

    private final Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint ring = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final float dp = getResources().getDisplayMetrics().density;

    @Nullable private Listener listener;
    private float x = -1;
    private float y = -1;
    private int dx;
    private int dy;
    private float speed;
    private long lastFrame;

    public PointerView(Context context, @Nullable AttributeSet attrs) {
        super(context, attrs);
        fill.setColor(0x59FFFFFF);
        ring.setStyle(Paint.Style.STROKE);
        ring.setColor(0xFFFFFFFF);
        ring.setStrokeWidth(2.5f * dp);
        ring.setShadowLayer(4 * dp, 0, 0, 0xB0000000);
    }

    void setListener(@Nullable Listener listener) {
        this.listener = listener;
    }

    void centre() {
        x = -1;
        y = -1;
        invalidate();
    }

    /** Takes the arrows and OK; everything else is somebody else's. */
    boolean onKey(KeyEvent event) {
        boolean down = event.getAction() == KeyEvent.ACTION_DOWN;
        int sx = 0;
        int sy = 0;
        switch (event.getKeyCode()) {
            case KeyEvent.KEYCODE_DPAD_LEFT:
                sx = -1;
                break;
            case KeyEvent.KEYCODE_DPAD_RIGHT:
                sx = 1;
                break;
            case KeyEvent.KEYCODE_DPAD_UP:
                sy = -1;
                break;
            case KeyEvent.KEYCODE_DPAD_DOWN:
                sy = 1;
                break;
            case KeyEvent.KEYCODE_DPAD_CENTER:
            case KeyEvent.KEYCODE_ENTER:
            case KeyEvent.KEYCODE_NUMPAD_ENTER:
                if (down && event.getRepeatCount() == 0 && listener != null) listener.onPointerPressed(x, y);
                return true;
            default:
                return false;
        }
        if (!down) {
            stop();
        } else if (event.getRepeatCount() == 0) {
            dx = sx;
            dy = sy;
            speed = 0;
            lastFrame = 0;
            // A single tap of the key should be a small, exact step.
            nudge(sx * 8 * dp, sy * 8 * dp);
            Choreographer.getInstance().removeFrameCallback(this);
            Choreographer.getInstance().postFrameCallbackDelayed(this, 160);
        }
        return true;
    }

    void stop() {
        dx = 0;
        dy = 0;
        Choreographer.getInstance().removeFrameCallback(this);
    }

    @Override
    public void doFrame(long nanos) {
        if (dx == 0 && dy == 0) return;
        float seconds = lastFrame == 0 ? 0.016f : Math.min((nanos - lastFrame) / 1e9f, 0.05f);
        lastFrame = nanos;
        speed = Math.min(speed + 900 * seconds, 720);
        float step = Math.max(speed, 120) * dp * seconds;
        nudge(dx * step, dy * step);
        Choreographer.getInstance().postFrameCallback(this);
    }

    private void nudge(float byX, float byY) {
        place();
        x = Math.max(0, Math.min(getWidth() - 1, x + byX));
        y = Math.max(0, Math.min(getHeight() - 1, y + byY));
        invalidate();
        if (listener != null) listener.onPointerMoved(x, y);
    }

    private void place() {
        if (x >= 0) return;
        x = getWidth() / 2f;
        y = getHeight() / 2f;
    }

    @Override
    protected void onDraw(Canvas canvas) {
        place();
        canvas.drawCircle(x, y, 13 * dp, fill);
        canvas.drawCircle(x, y, 13 * dp, ring);
        canvas.drawCircle(x, y, 1.5f * dp, ring);
    }

    @Override
    protected void onDetachedFromWindow() {
        stop();
        super.onDetachedFromWindow();
    }
}
