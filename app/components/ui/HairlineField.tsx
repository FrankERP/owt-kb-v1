// A hairline field whose label stands where the words go and rises, small, when the
// cursor comes or there is something written, while the rule under it is drawn from the
// left (the ten transitions, 2026-12-28; `docs/MOTION.md`). For a form where EVERY field
// is text: beside dates, menus and chips, which cannot do it, half the labels would float
// and half would not, so those keep `HAIRLINE_INPUT_CLASS` under a fixed label.
//
// All of it is CSS (`brand.css`, «Hairline field»): it works before hydration, which is
// when a browser fills a saved password in, and an interruption turns back from where it
// was. The label is drawn at its FINAL place and pushed down while the field is empty, so
// nothing below it moves, and a browser that does not know one of the selectors simply
// shows it up.
//
// The label is in the body face and in sentence case, not the small capitals of a fixed one:
// at rest it stands where the words go, at their size, and capitals there would shout. The
// iPhone's and Android's say it the same way.
//
// The input comes FIRST in the DOM because the label and the rule read its state
// (`input ~ label`). Its name is still the <label>'s, through `htmlFor`.
import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { HAIRLINE_FIELD_CLASS } from "./hairlineField";

type Props = Omit<ComponentPropsWithoutRef<"input">, "id" | "placeholder"> & {
  id: string;
  label: string;
  /** An example or a hint, seen only once the label is out of its way. */
  placeholder?: string;
  /** A control on the field's own rule («Mostrar»): a sibling of the input, never inside its label. */
  children?: ReactNode;
};

export default function HairlineField({ id, label, placeholder, className = "", children, ...input }: Props) {
  return (
    <div className="brand-field relative pt-5">
      {/* A space, not nothing: `:placeholder-shown` is what says the field is empty, and it needs one. */}
      <input {...input} id={id} placeholder={placeholder || " "} className={`block ${HAIRLINE_FIELD_CLASS} ${className}`.trim()} />
      <label htmlFor={id} className="brand-field-label absolute left-0 top-0 font-body text-[13px] leading-5 text-ink-muted">{label}</label>
      <span aria-hidden className="brand-sweep absolute inset-x-0 bottom-0 h-px bg-accent" />
      {children}
    </div>
  );
}
