import { useEffect, useState } from "react";
import type { Phase, SongRef } from "../shared/types.ts";
import { Stage } from "./Stage.tsx";

// A public showcase of the jukebox mechanism. It talks to no API: a script plays
// the same events as a game (judging, approval, rejection) in a loop.
const DEMO_SONGS: SongRef[] = [
  { title: "Strawberry Fields Forever", artist: "The Beatles", lengthMs: 245000 },
  { title: "Blueberry Hill", artist: "Fats Domino", lengthMs: 140000 },
  { title: "Cherry Cherry", artist: "Neil Diamond", lengthMs: 160000 },
  { title: "Peaches", artist: "The Stranglers", lengthMs: 240000 },
  { title: "Watermelon Sugar", artist: "Harry Styles", lengthMs: 174000 },
];

type Step = { phase: Phase; wait: number; add?: boolean; reject?: boolean };
const SCRIPT: Step[] = [
  { phase: "turn", wait: 2500 },
  { phase: "listening", wait: 1800 },
  { phase: "judging", wait: 2200 },
  { phase: "waiting_playing", wait: 4500, add: true },
  { phase: "turn", wait: 2500 },
  { phase: "judging", wait: 2000 },
  { phase: "turn", wait: 3500, reject: true },
  { phase: "judging", wait: 2000 },
  { phase: "waiting_playing", wait: 4500, add: true },
];

export function Demo() {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [phase, setPhase] = useState<Phase>("turn");
  const [songs, setSongs] = useState<SongRef[]>([]);
  const [verdict, setVerdict] = useState({ key: "", rejected: false });

  useEffect(() => {
    let step = 0;
    let count = 0;
    let timer = 0;
    const run = () => {
      const current = SCRIPT[step % SCRIPT.length];
      setPhase(current.phase);
      if (current.add) {
        count += 1;
        setSongs(DEMO_SONGS.slice(0, ((count - 1) % DEMO_SONGS.length) + 1));
        setVerdict({ key: `ok-${count}`, rejected: false });
      }
      if (current.reject) setVerdict({ key: `no-${step}`, rejected: true });
      step += 1;
      timer = window.setTimeout(run, current.wait);
    };
    run();
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <>
      <Stage
        slot={slot}
        phase={phase}
        songs={songs}
        verdictKey={verdict.key}
        rejected={verdict.rejected}
        star={false}
        accent="#e6a1b0"
        urgency={0}
      />
      <main className="screen demo">
        <div className="window demo-window" ref={setSlot}>
          <div className="glass" aria-hidden="true" />
        </div>
        <p className="demo-caption">
          <span className="plate small">Låtkedjan</span> {phase === "judging" ? "Domaren funderar" : phase === "waiting_playing" ? "Skivan läggs på" : "Visning"}
        </p>
      </main>
    </>
  );
}
