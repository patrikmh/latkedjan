import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Phase, SongRef } from "../shared/types.ts";
import type { Jukebox } from "./jukebox2d.ts";
import { signalSign } from "./ui.tsx";

/**
 * The jukebox behind the interface. One fixed canvas for the whole app: on menus it
 * fills the screen as a dim backdrop, in play it moves into the window the layout
 * leaves for it. If the canvas cannot start, a flat turntable takes its place in the window.
 */
/** Lights the window's neon frame for a moment, timed with the mechanism. */
function flashSlot(slot: HTMLElement | null, kind: "ok" | "bad" | "milestone") {
  if (!slot) return;
  slot.dataset.flash = "";
  void slot.offsetWidth;
  slot.dataset.flash = kind;
  if (kind !== "bad") window.setTimeout(() => signalSign(kind === "milestone" ? "chase" : "flash"), 1100);
  window.setTimeout(() => {
    if (slot.dataset.flash === kind) delete slot.dataset.flash;
  }, 2600);
}

export function Stage({
  slot,
  phase,
  songs,
  verdictKey,
  rejected,
  star,
  accent,
  urgency,
  progress = null,
  artwork = null,
}: {
  slot: HTMLElement | null;
  phase: Phase;
  songs: SongRef[];
  verdictKey: string;
  rejected: boolean;
  star: boolean;
  accent: string;
  urgency: number;
  progress?: number | null;
  artwork?: { key: string; url: string } | null;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const jukeboxRef = useRef<Jukebox | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const knownChain = useRef(songs.length);

  // Start the jukebox once.
  useEffect(() => {
    let cancelled = false;
    const canvas = canvasRef.current;
    if (!canvas) return;
    void import("./jukebox2d.ts")
      .then(({ createJukebox }) => createJukebox(canvas))
      .then((jukebox) => {
        if (cancelled) {
          jukebox.destroy();
          return;
        }
        jukeboxRef.current = jukebox;
        const box = boxRef.current?.getBoundingClientRect();
        if (box) jukebox.resize(box.width, box.height);
        jukebox.setSongs(songs);
        knownChain.current = songs.length;
        setStatus("ready");
      })
      .catch((error) => {
        console.warn("jukebox_3d_unavailable", error);
        if (!cancelled) setStatus("failed");
      });
    return () => {
      cancelled = true;
      jukeboxRef.current?.destroy();
      jukeboxRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Follow the slot (or the whole screen) and keep the renderer the same size as the box.
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const place = () => {
      const rect = slot?.getBoundingClientRect();
      if (rect && rect.width > 0) {
        box.style.left = `${rect.left}px`;
        box.style.top = `${rect.top}px`;
        box.style.width = `${rect.width}px`;
        box.style.height = `${rect.height}px`;
      } else {
        box.style.left = "0px";
        box.style.top = "0px";
        box.style.width = `${window.innerWidth}px`;
        box.style.height = `${window.innerHeight}px`;
      }
    };
    // A new place (menu ↔ game) is a cut with a short fade, never a slide across the interface.
    box.style.transition = "none";
    box.style.opacity = "0";
    place();
    const fade = requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        box.style.transition = "opacity 0.45s ease";
        box.style.opacity = "1";
      }),
    );
    const observer = new ResizeObserver(place);
    if (slot) observer.observe(slot);
    window.addEventListener("resize", place);
    return () => {
      cancelAnimationFrame(fade);
      observer.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [slot]);

  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const observer = new ResizeObserver(([entry]) => {
      jukeboxRef.current?.resize(entry.contentRect.width, entry.contentRect.height);
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    jukeboxRef.current?.setFraming(slot ? "window" : "backdrop");
  }, [slot, status]);

  useEffect(() => {
    jukeboxRef.current?.setPhase(phase);
  }, [phase, status]);

  useEffect(() => {
    jukeboxRef.current?.setAccent(accent);
  }, [accent, status]);

  useEffect(() => {
    jukeboxRef.current?.setUrgency(urgency);
  }, [urgency, status]);

  useEffect(() => {
    jukeboxRef.current?.setProgress(progress);
  }, [progress, status]);

  useEffect(() => {
    if (artwork) jukeboxRef.current?.setArtwork(artwork.key, artwork.url);
  }, [artwork?.key, artwork?.url, status]);

  // A longer chain means a new approved record: pick it. A shorter one is a new chain.
  useEffect(() => {
    const jukebox = jukeboxRef.current;
    if (!jukebox) return;
    if (songs.length > knownChain.current) {
      const index = songs.length - 1;
      jukebox.approve(songs[index], index, star);
      flashSlot(slot, (index + 1) % 5 === 0 ? "milestone" : "ok");
    } else {
      jukebox.setSongs(songs);
    }
    knownChain.current = songs.length;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [songs.length, status]);

  useEffect(() => {
    if (verdictKey && rejected) {
      jukeboxRef.current?.reject();
      flashSlot(slot, "bad");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [verdictKey]);

  const spinning = !["start", "summary", "paused", "chain_broken", "theme"].includes(phase);
  return (
    <div ref={boxRef} className={`stage-box ${slot ? "in-window" : "backdrop"} stage-${status}`} aria-hidden="true">
      <canvas ref={canvasRef} className="stage-canvas" />
      {status !== "ready" && slot ? (
        <div className="flat-deck">
          <div className={`flat-record ${spinning ? "spinning" : ""}`}>
            <div className="flat-label">
              <span>{songs.at(-1)?.title ?? "Låtkedjan"}</span>
              <small>{songs.at(-1)?.artist ?? "45 varv"}</small>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
