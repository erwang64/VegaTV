import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { AnimatePresence } from "motion/react";
import React, { useState } from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { Intro } from "./components/Intro";
import { UpdateNotice } from "./components/UpdateNotice";
import "./index.css";

const SEEN = "vegatv.intro";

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
