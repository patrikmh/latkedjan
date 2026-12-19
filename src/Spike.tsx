import { useEffect, useState } from "react";
import { api } from "./api.ts";
import { speechAvailable } from "./speech.ts";

export function Spike() {
  const [lines, setLines] = useState<string[]>([]);
  const [level, setLevel] = useState(0);

  function log(line: string) {
    setLines((current) => [...current, `${new Date().toLocaleTimeString("sv-SE")} ${line}`]);
  }

  async function send() {
    await api("/api/spike-log", { method: "POST", body: JSON.stringify({ lines, ua: navigator.userAgent }) });
    log("Skickat till servern.");
  }

  async function mic() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const audio = new AudioContext();
      const source = audio.createMediaStreamSource(stream);
      const analyser = audio.createAnalyser();
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      const started = Date.now();
      const tick = () => {
        analyser.getByteTimeDomainData(data);
        const peak = data.reduce((max, value) => Math.max(max, Math.abs(value - 128)), 0);
        setLevel(peak);
        if (Date.now() - started < 4000) requestAnimationFrame(tick);
        else {
          stream.getTracks().forEach((track) => track.stop());
          log(`Mikrofon: toppnivå ${peak}.`);
        }
      };
      tick();
      log("Mikrofon öppnad.");
    } catch (error) {
      log(`Mikrofonfel: ${error instanceof Error ? error.message : "okänt"}`);
    }
  }

  function speech() {
    log(`Taligenkänning finns: ${speechAvailable() ? "ja" : "nej"}`);
    const voices = window.speechSynthesis?.getVoices() ?? [];
    const swedish = voices.filter((voice) => voice.lang.toLowerCase().startsWith("sv"));
    log(`Svenska röster: ${swedish.map((voice) => voice.name).join(", ") || "inga"}`);
    log(`localStorage: ${typeof localStorage !== "undefined" ? "ja" : "nej"}`);
    log(`Fönster: ${window.innerWidth}×${window.innerHeight}`);
  }

  function tone() {
    const audio = new AudioContext();
    const osc = audio.createOscillator();
    osc.frequency.value = 440;
    osc.connect(audio.destination);
    osc.start();
    osc.stop(audio.currentTime + 0.4);
    log("Spelade en ton. Lyssna om bilens musik ändras.");
  }

  return (
    <main className="app">
      <h1 className="logo">LÅTKEDJAN</h1>
      <p className="definition">Fas 0, spiketest. Kör testerna i bilen och läs av resultaten.</p>
      <div className="row">
        <button className="big" onClick={() => void mic()}>Mikrofon</button>
        <button className="big" onClick={speech}>Tal och lagring</button>
        <button className="big" onClick={tone}>Ljud</button>
        <button className="big primary" onClick={() => void send()}>Spara logg</button>
      </div>
      <div className="panel" style={{ height: 18 }}>
        <div style={{ width: `${Math.min(100, level)}%`, height: "100%", background: "var(--ok)" }} />
      </div>
      <pre className="panel" style={{ overflow: "auto", fontSize: 20 }}>{lines.join("\n")}</pre>
    </main>
  );
}
