// A key of the keyboard, drawn as one. NEUTRAL: no hooks.
import type { ComponentPropsWithoutRef } from "react";

export default function Keycap({ className = "text-ink", ...rest }: ComponentPropsWithoutRef<"kbd">) {
  return <kbd className={`rounded border border-ink/[0.18] px-1.5 py-0.5 font-label text-[13px] font-semibold ${className}`} {...rest} />;
}
