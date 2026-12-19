import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// The neon logo waits for Monoton so it lights up once instead of swapping fonts.
const markFontsReady = () => document.documentElement.classList.add("fonts-ready");
window.setTimeout(markFontsReady, 1500);
void document.fonts?.load('400 1em "Monoton"').then(markFontsReady, markFontsReady);
