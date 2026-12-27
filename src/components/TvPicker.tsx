import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { Check } from "lucide-react";
import { registerBackInterceptor } from "@/lib/backHandler";

export interface TvOption {
  value: string;
  label: string;
  note?: string;
}

/**
 * A list at the side of the screen to choose one thing from, matching the one
 * the TV player opens. It holds the remote until something is chosen or Back
 * is pressed, and then gives it back to whatever opened it.
 */
export default function TvPicker({
  title,
  options,
  value,
  onPick,
  onClose,
}: {
  title: string;
  options: TvOption[];
  value: string;
  onPick: (value: string) => void;
  onClose: () => void;
}) {
  const chosen = useRef<HTMLButtonElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    chosen.current?.focus();
    const release = registerBackInterceptor(() => {
      close.current();
      return true;
    });
    return () => {
      release();
      opener?.focus({ preventScroll: true });
    };
  }, []);

  // On the body, because the page slides: inside it, "fixed" would mean fixed to the page.
  return createPortal(
    <div className="fixed inset-0 z-[60] bg-black/60" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-focus-trap
        onClick={(e) => e.stopPropagation()}
        className="tv-picker absolute inset-y-0 right-0 flex w-[22rem] flex-col bg-popover pt-10"
      >
        <h2 className="px-9 pb-4 text-2xl font-semibold text-white">{title}</h2>
        <div className="scrollbar-hide flex-1 space-y-1 overflow-y-auto px-6 pb-10 pt-1">
          {options.map((o) => (
            <button
              key={o.value}
              ref={o.value === value ? chosen : undefined}
              type="button"
              data-tv-autofocus={o.value === value ? "" : undefined}
              aria-current={o.value === value}
              onClick={() => onPick(o.value)}
              className="flex w-full items-center gap-4 rounded-xl px-4 py-3 text-left text-white outline-none focus-visible:bg-white focus-visible:text-black focus-visible:outline-none"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-base font-medium">{o.label}</span>
                {o.note && <span className="block text-[13px] opacity-60">{o.note}</span>}
              </span>
              {o.value === value && <Check size={20} className="shrink-0" />}
            </button>
          ))}
        </div>
      </div>
    </div>,
    document.body
  );
}
