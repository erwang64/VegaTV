import { exit, onBackButtonPress } from "@tauri-apps/api/app";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { AnimatePresence } from "motion/react";
import React, { useState } from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { Intro } from "./components/Intro";
import { UpdateNotice } from "./components/UpdateNotice";
import { isAndroid, platform } from "./lib/platform";
import { enableSpatialNavigation } from "./lib/spatial";
import "./index.css";

const SEEN = "vegatv.intro";

// Le style s'adapte : télécommande, écran tactile ou souris.
document.documentElement.dataset.platform = platform;
if (platform === "tv") enableSpatialNavigation();

// Retour sur Android : ferme le plein écran, puis ce qui est ouvert, puis revient à la page précédente.
if (isTauri() && isAndroid) {
  void onBackButtonPress(() => {
    if (document.fullscreenElement) {
      void document.exitFullscreen();
      return;
    }
    const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    (document.activeElement ?? document.body).dispatchEvent(escape);
    if (escape.defaultPrevented) return;
    if (window.location.hash && window.location.hash !== "#/") window.history.back();
    else void exit(0);
  });
}

// La fenêtre s'ouvre agrandie ; F11 passe en plein écran et en sort.
if (isTauri()) {
  window.addEventListener("keydown", (e) => {
    if (e.key !== "F11") return;
    e.preventDefault();
    const app = getCurrentWindow();
    void app.isFullscreen().then((full) => app.setFullscreen(!full));
  });
}

/** L'application se charge sous l'intro, jouée une fois par lancement. */
function Root() {
  const [intro, setIntro] = useState(() => !sessionStorage.getItem(SEEN));
  const finish = () => {
    sessionStorage.setItem(SEEN, "1");
    setIntro(false);
  };
  return (
    <>
      <App />
      <UpdateNotice />
      <AnimatePresence>{intro && <Intro key="intro" onDone={finish} />}</AnimatePresence>
    </>
  );
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>,
);
