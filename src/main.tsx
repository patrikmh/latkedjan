import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// The nameplate and theme wait for the display face so they appear once, without a font swap.
const markFontsReady = () => document.documentElement.classList.add("fonts-ready");
window.setTimeout(markFontsReady, 1500);
void document.fonts?.load('400 1em "LK Display"').then(markFontsReady, markFontsReady);
