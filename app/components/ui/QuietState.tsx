// app/components/ui/QuietState.tsx
// What a page or a list says when it has nothing to show: a small icon, one sentence, one thing
// to do. The same layout for nothing yet, a search with no match and a failed read, so none of
// them shouts louder than the others. The iPhone's `QuietState` and Android's are the same block.
//
// NEUTRAL module: no hooks, so a page rendered on the server draws it as JSX. A failed read on
// such a page passes `<RetryRead />` as its action.
import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { WarningIcon } from "./icons";

type Props = Omit<ComponentPropsWithoutRef<"div">, "children"> & {
  /** One sentence. */
  text: ReactNode;
  /** A failed read. Without it the state is an empty one, and says so with its own `icon`. */
  failed?: boolean;
  icon?: ReactNode;
  /** `h1` where this is the whole page (`error.tsx`, `not-found.tsx`). */
  as?: "p" | "h1";
  /** The one action, and a quiet one: the outlined `Button`, `size="lg"`. Only a whole-page error fills it. */
  children?: ReactNode;
};

export default function QuietState({ text, failed = false, icon, as: Text = "p", children, className = "", ...rest }: Props) {
  return (
    <div className={`mx-auto flex max-w-[420px] flex-col items-center gap-3 px-6 py-9 text-center ${className}`} {...rest}>
      <span aria-hidden="true" className="text-ink-dim">{failed ? <WarningIcon size={24} /> : icon}</span>
      <Text className="font-body text-base text-ink-muted">{text}</Text>
      {children && <div className="pt-1">{children}</div>}
    </div>
  );
}
