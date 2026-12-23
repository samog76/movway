import { describe, it, expect, vi, afterEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import GuardedEmbedPlayer from "@/components/GuardedEmbedPlayer";
import { getProvider, isScreenGuarded } from "@/lib/providers";
import type { Playback } from "@/lib/embedBridge";
import * as fullscreen from "@/lib/fullscreen";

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
      liftKey="vidcore|movie|27205"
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

  it("leaves a watch party guest only fullscreen, the host having the rest", () => {
    const { container, onTogglePlay } = mount({ locked: true });
    fireEvent.click(container.querySelector("[data-screen-guard]")!);
    fireEvent.keyDown(container.querySelector("[data-player-box]")!, { key: " " });
    expect(onTogglePlay).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("Pause")).toBeNull();
    expect(screen.getByLabelText("Seek")).toBeDisabled();
    expect(screen.getByLabelText("Fullscreen")).toBeInTheDocument();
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

  it("stays lifted across Movway's reloads of the same title, then guards a new one", () => {
    const props = (frameKey: string, liftKey: string) => ({
      embedUrl: `https://vidlink.pro/movie/27205?startAt=${frameKey}`,
      frameKey,
      liftKey,
      title: "Inception",
      iframeRef: createRef<HTMLIFrameElement>(),
      provider: getProvider("vidlink"),
      playback: { position: 300, duration: 8880, reported: false },
      paused: false,
      onTogglePlay: vi.fn(),
      onSeekTo: vi.fn(),
      onSeekBy: vi.fn(),
    });
    const { container, rerender } = render(<GuardedEmbedPlayer {...props("1", "vidlink|movie|27205")} />);
    fireEvent.click(screen.getByText(/Player not starting/));
    expect(container.querySelector("[data-screen-guard]")).toBeNull();

    // A seek reloads the frame: still lifted, and the viewer is told to tap.
    rerender(<GuardedEmbedPlayer {...props("2", "vidlink|movie|27205")} />);
    expect(container.querySelector("[data-screen-guard]")).toBeNull();
    expect(container.querySelector("iframe")!.className).not.toContain("pointer-events-none");
    expect(screen.getByText("Tap the video to continue")).toBeTruthy();

    // A different title is guarded again.
    rerender(<GuardedEmbedPlayer {...props("3", "vidlink|movie|603")} />);
    expect(container.querySelector("[data-screen-guard]")).not.toBeNull();
  });

  it("can be turned back on by hand", () => {
    const { container } = mount();
    fireEvent.click(screen.getByText(/Player not starting/));
    fireEvent.click(screen.getByText(/Turn the guard back on/));
    expect(container.querySelector("[data-screen-guard]")).not.toBeNull();
  });

  it("shows no frame at all while paused, which is what stops playback", () => {
    const { container } = mount({ embedUrl: "", paused: true });
    expect(container.querySelector("iframe")).toBeNull();
    expect(screen.getByText(/Paused at 02:00/)).toBeTruthy();
  });
});

describe("fullscreen in the guarded player", () => {
  afterEach(() => vi.restoreAllMocks());

  it("fills the window when the browser refuses real fullscreen, and Escape restores it", async () => {
    vi.spyOn(fullscreen, "requestElementFullscreen").mockResolvedValue(false);
    const { container } = mount();
    const box = container.querySelector("[data-player-box]") as HTMLElement;
    await act(async () => {
      fireEvent.click(screen.getByLabelText("Fullscreen"));
    });
    expect(box.getAttribute("data-expanded")).toBe("true");
    expect(box.className).toContain("fixed");
    expect(screen.getByLabelText("Exit fullscreen")).toBeTruthy();
    act(() => {
      fireEvent.keyDown(window, { key: "Escape" });
    });
    expect(box.hasAttribute("data-expanded")).toBe(false);
  });

  it("uses real fullscreen where the browser allows it", async () => {
    const request = vi.spyOn(fullscreen, "requestElementFullscreen").mockResolvedValue(true);
    const { container } = mount();
    await act(async () => {
      fireEvent.click(screen.getByLabelText("Fullscreen"));
    });
    expect(request).toHaveBeenCalledTimes(1);
    expect(container.querySelector("[data-player-box]")!.hasAttribute("data-expanded")).toBe(false);
  });
});
