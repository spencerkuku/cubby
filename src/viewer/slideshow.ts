// Slideshow mode for the PowerPoint preview: shows the slides already rendered in the deck one
// at a time, full screen where the browser allows it. Nothing is fetched again, so a
// view-limited file isn't counted twice.

interface Labels {
  play: string;
  exit: string;
  prev: string;
  next: string;
}

export function setupSlideshow(deck: HTMLElement, playButton: HTMLButtonElement, labels: Labels) {
  const slides = [...deck.querySelectorAll<HTMLElement>(".slide-wrap")];
  if (slides.length === 0) return;

  let current = 0;
  let active = false;

  const bar = document.createElement("div");
  bar.className = "show-bar";
  bar.hidden = true;
  const button = (text: string, label: string, onClick: () => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = text;
    b.title = label;
    b.setAttribute("aria-label", label);
    b.addEventListener("click", onClick);
    return b;
  };
  const counter = document.createElement("span");
  bar.append(
    button("‹", labels.prev, () => go(current - 1)),
    counter,
    button("›", labels.next, () => go(current + 1)),
    button("✕", labels.exit, () => stop()),
  );
  document.body.append(bar);

  function go(i: number) {
    current = Math.max(0, Math.min(slides.length - 1, i));
    slides.forEach((s, j) => s.classList.toggle("current", j === current));
    counter.textContent = `${current + 1} / ${slides.length}`;
  }

  function start() {
    // Start from the slide at the top of the screen, so scrolling to one and pressing Play works.
    const visible = slides.findIndex((s) => s.getBoundingClientRect().bottom > 80);
    active = true;
    document.body.classList.add("presenting");
    bar.hidden = false;
    go(visible < 0 ? 0 : visible);
    // Not every browser (or an iframe without permission) allows full screen; the overlay still works.
    document.documentElement.requestFullscreen?.().catch(() => {});
  }

  function stop() {
    if (!active) return;
    active = false;
    document.body.classList.remove("presenting");
    bar.hidden = true;
    slides.forEach((s) => s.classList.remove("current"));
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    slides[current]!.scrollIntoView({ block: "start" });
  }

  playButton.textContent = `▶ ${labels.play}`;
  playButton.hidden = false;
  playButton.addEventListener("click", start);

  document.addEventListener("keydown", (e) => {
    if (!active || e.altKey || e.ctrlKey || e.metaKey) return;
    const k = e.key;
    if (k === "ArrowRight" || k === "ArrowDown" || k === "PageDown" || k === " " || k === "Enter") go(current + 1);
    else if (k === "ArrowLeft" || k === "ArrowUp" || k === "PageUp" || k === "Backspace") go(current - 1);
    else if (k === "Home") go(0);
    else if (k === "End") go(slides.length - 1);
    else if (k === "Escape") stop();
    else return;
    e.preventDefault();
  });

  // Leaving full screen (Esc is taken by the browser there) ends the slideshow too.
  document.addEventListener("fullscreenchange", () => {
    if (active && !document.fullscreenElement) stop();
  });

  // Click the left third to go back, anywhere else to go forward.
  deck.addEventListener("click", (e) => {
    if (!active) return;
    go(e.clientX < window.innerWidth / 3 ? current - 1 : current + 1);
  });

  let touchX: number | null = null;
  deck.addEventListener("touchstart", (e) => (touchX = e.touches[0]?.clientX ?? null), { passive: true });
  deck.addEventListener("touchend", (e) => {
    const x = e.changedTouches[0]?.clientX;
    if (!active || touchX === null || x === undefined) return;
    const dx = x - touchX;
    touchX = null;
    if (Math.abs(dx) > 40) {
      go(dx < 0 ? current + 1 : current - 1);
      e.preventDefault(); // a swipe isn't also a tap
    }
  });
}
