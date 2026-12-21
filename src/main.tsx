import { AnimatePresence } from "motion/react";
import React, { useState } from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { Intro } from "./components/Intro";
import "./index.css";

const SEEN = "vegatv.intro";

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
      <AnimatePresence>{intro && <Intro key="intro" onDone={finish} />}</AnimatePresence>
    </>
  );
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>,
);
