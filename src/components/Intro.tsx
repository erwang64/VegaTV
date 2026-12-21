import { motion, useReducedMotion } from "motion/react";
import { useEffect, useRef } from "react";

/** Durée avant que l'intro ne s'efface d'elle-même. */
const HOLD_MS = 2000;
const EASE = [0.16, 1, 0.3, 1] as const;
const WORD = "VegaTV";

/**
 * Intro au lancement : les deux lames du logo se rejoignent, un reflet les traverse,
 * puis le nom apparaît. Un clic ou une touche la passe.
 */
export function Intro({ onDone }: { onDone: () => void }) {
  const reduced = useReducedMotion();
  const done = useRef(onDone);
  done.current = onDone;

  useEffect(() => {
    const finish = () => done.current();
    const timer = window.setTimeout(finish, reduced ? 0 : HOLD_MS);
    window.addEventListener("keydown", finish);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", finish);
    };
  }, [reduced]);

  return (
    <motion.div
      aria-hidden
      onClick={() => done.current()}
      initial={{ opacity: 1 }}
      exit={{ opacity: 0, scale: 1.04, filter: "blur(6px)" }}
      transition={{ duration: 0.5, ease: "easeInOut" }}
      className="fixed inset-0 z-100 flex items-center justify-center overflow-hidden bg-night"
    >
      {/* Halo qui naît au moment où les lames se rejoignent. */}
      <motion.div
        initial={{ opacity: 0, scale: 0.4 }}
        animate={{ opacity: [0, 0.55, 0.25], scale: [0.4, 1.3, 1.6] }}
        transition={{ delay: 0.45, duration: 1.4, ease: "easeOut" }}
        className="absolute size-[70vmin] rounded-full bg-[radial-gradient(circle,rgb(12_192_223/0.35),rgb(0_86_204/0.12)_45%,transparent_70%)]"
      />

      <div className="relative flex flex-col items-center gap-6">
        <div className="relative size-28 sm:size-36">
          {/* Chaque moitié de l'image est une lame. */}
          {(
            [
              { clip: "inset(0 50% 0 0)", x: -70, rotate: -10 },
              { clip: "inset(0 0 0 50%)", x: 70, rotate: 10 },
            ] as const
          ).map(({ clip, x, rotate }) => (
            <motion.img
              key={clip}
              src="/logo.png"
              alt=""
              draggable={false}
              style={{ clipPath: clip }}
              initial={{ x, rotate, opacity: 0, filter: "blur(8px)" }}
              animate={{ x: 0, rotate: 0, opacity: 1, filter: "blur(0px)" }}
              transition={{ duration: 0.75, ease: EASE }}
              className="absolute inset-0 size-full"
            />
          ))}
          {/* Reflet, découpé à la forme du logo. */}
          <motion.div
            initial={{ backgroundPositionX: "150%" }}
            animate={{ backgroundPositionX: "-50%" }}
            transition={{ delay: 0.7, duration: 0.8, ease: "easeInOut" }}
            style={{
              maskImage: "url(/logo.png)",
              WebkitMaskImage: "url(/logo.png)",
              maskSize: "contain",
              WebkitMaskSize: "contain",
              backgroundImage: "linear-gradient(105deg, transparent 35%, rgb(255 255 255 / 0.85) 50%, transparent 65%)",
              backgroundSize: "250% 100%",
              backgroundRepeat: "no-repeat",
            }}
            className="absolute inset-0"
          />
        </div>

        <h1 className="flex text-4xl font-extrabold tracking-tight sm:text-5xl">
          {[...WORD].map((letter, index) => (
            <motion.span
              key={index}
              initial={{ opacity: 0, y: 14, filter: "blur(4px)" }}
              animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
              transition={{ delay: 0.85 + index * 0.05, duration: 0.5, ease: EASE }}
              className={index >= 4 ? "text-vega" : undefined}
            >
              {letter}
            </motion.span>
          ))}
        </h1>
      </div>
    </motion.div>
  );
}
