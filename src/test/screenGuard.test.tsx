import { describe, it, expect, vi, afterEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import GuardedEmbedPlayer from "@/components/GuardedEmbedPlayer";
import { getProvider, isScreenGuarded } from "@/lib/providers";
import type { Playback } from "@/lib/embedBridge";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

function mount(over: Partial<React.ComponentProps<typeof GuardedEmbedPlayer>> = {}) {
  const handlers = { onTogglePlay: vi.fn(), onSeekTo: vi.fn(), onSeekBy: vi.fn() };
  const playback: Playback = { position: 120, duration: 8880, reported: true };
  const utils = render(
    <GuardedEmbedPlayer
      embedUrl="https://vidcore.io/movie/27205?autoPlay=true"
      frameKey="vidcore|1"
      title="Inception"
      iframeRef={createRef<HTMLIFrameElement>()}
      provider={getProvider("vidcore")}
      playback={playback}
      paused={false}
      {...handlers}
      {...over}
    />
  );
  return { ...utils, ...handlers };
}

describe("screen guard setting", () => {
  it("guards only the sources it names", () => {
    expect(isScreenGuarded("vidcore")).toBe(false);
    vi.stubEnv("VITE_SCREEN_GUARD_SOURCES", " VidCore , vidlink");
    expect(isScreenGuarded("vidcore")).toBe(true);
    expect(isScreenGuarded("vidlink")).toBe(true);
    expect(isScreenGuarded("vidsrc")).toBe(false);
  });
});

describe("GuardedEmbedPlayer", () => {
  it("covers the frame so clicks reach the guard, never the source's page", () => {
    const { container, onTogglePlay } = mount();
    const frame = container.querySelector("iframe")!;
    const guard = container.querySelector("[data-screen-guard]")!;
    expect(frame.className).toContain("pointer-events-none");
    expect(frame.tabIndex).toBe(-1);
    fireEvent.click(guard);
    expect(onTogglePlay).toHaveBeenCalledTimes(1);
  });

  it("drives the source through Movway's own buttons", () => {
    const { onSeekBy, onTogglePlay } = mount();
    fireEvent.click(screen.getByLabelText("Forward 10 seconds"));
    fireEvent.click(screen.getByLabelText("Back 10 seconds"));
    fireEvent.click(screen.getByLabelText("Pause"));
    expect(onSeekBy.mock.calls).toEqual([[10], [-10]]);
    expect(onTogglePlay).toHaveBeenCalledTimes(1);
  });

  it("turns a whole drag of the scrub bar into one seek, once it settles", () => {
    vi.useFakeTimers();
    const { onSeekTo } = mount();
    const bar = screen.getByLabelText("Seek");
    for (const v of [200, 400, 600, 900]) fireEvent.change(bar, { target: { value: String(v) } });
    expect(onSeekTo).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(700));
    expect(onSeekTo.mock.calls).toEqual([[900]]);
  });

  it("can be lifted for one load when a source only starts after a click inside it", () => {
    const { container, rerender } = mount();
    fireEvent.click(screen.getByText(/Player not starting/));
    expect(container.querySelector("[data-screen-guard]")).toBeNull();
    expect(container.querySelector("iframe")!.className).not.toContain("pointer-events-none");
    // The next load is guarded again.
    rerender(
      <GuardedEmbedPlayer
        embedUrl="https://vidcore.io/movie/27205?autoPlay=true&startAt=300"
        frameKey="vidcore|2"
        title="Inception"
        iframeRef={createRef<HTMLIFrameElement>()}
        provider={getProvider("vidcore")}
        playback={{ position: 300, duration: 8880, reported: false }}
        paused={false}
        onTogglePlay={vi.fn()}
        onSeekTo={vi.fn()}
        onSeekBy={vi.fn()}
      />
    );
    expect(container.querySelector("[data-screen-guard]")).not.toBeNull();
  });

  it("shows no frame at all while paused, which is what stops playback", () => {
    const { container } = mount({ embedUrl: "", paused: true });
    expect(container.querySelector("iframe")).toBeNull();
    expect(screen.getByText(/Paused at 02:00/)).toBeTruthy();
  });
});
