import type { ReactNode } from "react";
import { isTvDevice } from "@/lib/tv";

/**
 * The boxes lib/tvGlide.ts slides, around everything a scroller holds. Three,
 * because a press can come while the last two are still being answered. The
 * website scrolls by itself and gets its children as they are.
 */
export default function TvSlide({ children }: { children: ReactNode }) {
  if (!isTvDevice()) return <>{children}</>;
  return (
    <div data-tv-slide>
      <div data-tv-slide>
        <div data-tv-slide>{children}</div>
      </div>
    </div>
  );
}
