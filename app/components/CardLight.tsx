// The light a card carries in its top left corner, in the colour of its day or its audience
// («Bloque con luz», 2.0). It took the place of the 3 px rail down the card's edge: the date
// leaf's solid head says which day it is, and this light is only what that colour throws on the
// card. Decorative, and weak enough that every word over it keeps its contrast on the card.
//
// NEUTRAL: no hooks.
export default function CardLight({ glow, low = false }: { glow?: string; /** A dense card (Roles del mes): half the light. */ low?: boolean }) {
  if (!glow) return null;
  return (
    <span
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 ${low ? "opacity-50" : ""}`}
      style={{ background: `radial-gradient(22rem 11rem at 0% 0%, ${glow}, transparent 72%)` }}
    />
  );
}
