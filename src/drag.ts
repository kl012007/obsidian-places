/** A drag shorter than this is still a tap. */
const TAP = 6;
/** Pixels per millisecond from which a flick counts, however short it was. */
const FLICK = 0.4;

/** Whether the sheet ends up open. `at` is how far down it was let go, from 0 (open) to `down` (closed). */
export function endsOpen(at: number, down: number, speed: number): boolean {
  if (Math.abs(speed) >= FLICK) return speed < 0;
  return at < down / 2;
}

/** How far down the sheet is right now, also while it still moves. */
export const offsetOf = (sheet: HTMLElement): number => new DOMMatrix(getComputedStyle(sheet).transform).m42;

interface Options {
  /** Whether it can be dragged at the moment. */
  active: () => boolean;
  /** How far down the sheet is when closed. Asked while it doesn't animate. */
  down: () => number;
  done: (open: boolean) => void;
}

/** Lets the sheet be pulled up and down by these parts of it. Taps on them keep working. */
export function dragSheet(sheet: HTMLElement, grips: HTMLElement[], { active, down, done }: Options): void {
  let drag: { id: number; y: number; from: number; at: number; down: number; moved: boolean; lastY: number; time: number; speed: number } | null = null;
  let endedAt = -Infinity;

  const end = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.id) return;
    const { moved, at, down, from, time } = drag;
    // Held still before letting go is not a flick.
    const speed = e.timeStamp - time > 100 ? 0 : drag.speed;
    drag = null;
    if (!moved) return;
    endedAt = e.timeStamp;
    sheet.removeClass("is-dragging");
    sheet.style.removeProperty("transform");
    done(e.type === "pointercancel" ? from < down / 2 : endsOpen(at, down, speed));
  };

  for (const grip of grips) {
    // Otherwise Obsidian takes a swipe here for one of its own gestures.
    grip.dataset.ignoreSwipe = "true";
    for (const type of ["touchstart", "touchmove"] as const) grip.addEventListener(type, (e) => active() && e.stopPropagation(), { passive: true });

    grip.addEventListener("pointerdown", (e) => {
      if (drag || !active() || !e.isPrimary || e.button !== 0 || (e.target as HTMLElement).closest("select")) return;
      // A mouse is quickly off the thin handle. What was pressed keeps it, so a tap still arrives there.
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
      const from = offsetOf(sheet);
      drag = { id: e.pointerId, y: e.clientY, from, at: from, down: 0, moved: false, lastY: e.clientY, time: e.timeStamp, speed: 0 };
    });
    grip.addEventListener("pointermove", (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      if (!drag.moved) {
        if (Math.abs(e.clientY - drag.y) < TAP) return;
        drag.moved = true;
        sheet.addClass("is-dragging");
        drag.down = down();
      }
      drag.at = Math.min(drag.down, Math.max(0, drag.from + e.clientY - drag.y));
      if (e.timeStamp > drag.time) drag.speed = (e.clientY - drag.lastY) / (e.timeStamp - drag.time);
      drag.lastY = e.clientY;
      drag.time = e.timeStamp;
      sheet.style.transform = `translateY(${drag.at}px)`;
    });
    grip.addEventListener("pointerup", end);
    grip.addEventListener("pointercancel", end);
    // The click that follows a drag with a mouse would move it back.
    grip.addEventListener("click", (e) => e.timeStamp - endedAt < 50 && e.stopImmediatePropagation(), { capture: true });
  }
}
