import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from "react";

export function Page({ children }: { children: ReactNode }) {
  return (
    <main className="relative flex min-h-dvh flex-col items-center justify-center gap-10 p-6 pt-[calc(6rem+env(safe-area-inset-top))]">
      <div className="absolute top-[calc(1.25rem+env(safe-area-inset-top))] left-6 sm:left-12">
        <Brand />
      </div>
      {children}
    </main>
  );
}

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <span className="flex items-center gap-1.5">
      <img src="/logo.png" alt={compact ? "VegaTV" : ""} className="size-10" />
      <span className={`text-xl font-extrabold tracking-tight ${compact ? "hidden lg:inline" : ""}`}>VegaTV</span>
    </span>
  );
}

export function Avatar({ name, color }: { name: string; color: string }) {
  return (
    <span
      className="flex size-full items-center justify-center rounded-md font-bold text-white"
      style={{ backgroundColor: color, containerType: "size" }}
    >
      <span className="text-[45cqh] leading-none">{name.trim().charAt(0).toUpperCase() || "?"}</span>
    </span>
  );
}

const variants = {
  primary: "bg-white text-black hover:bg-white/80",
  secondary: "bg-white/15 text-white backdrop-blur hover:bg-white/25",
  ghost: "border border-white/30 text-white/70 hover:border-white hover:text-white",
  danger: "text-red-400 hover:text-red-300",
};

export function Button({
  variant = "primary",
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof variants }) {
  return (
    <button
      type="button"
      className={`inline-flex items-center justify-center gap-2 rounded px-6 py-2.5 font-bold transition-colors disabled:opacity-40 ${variants[variant]} ${className}`}
      {...props}
    />
  );
}

export function Field({ label, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return (
    <label className="flex flex-col gap-1.5 text-sm font-medium text-white/60">
      {label}
      <input
        className="rounded border border-white/20 bg-panel px-4 py-3 text-base text-white select-text placeholder:text-white/25 focus:border-white"
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        {...props}
      />
    </label>
  );
}

export const PlayIcon = () => (
  <svg viewBox="0 0 24 24" className="size-5 fill-current" aria-hidden>
    <path d="M7 4v16l13-8z" />
  </svg>
);
