import Button from "../components/ui/Button";
import QuietState from "@/app/components/ui/QuietState";
import { WarningIcon } from "@/app/components/ui/icons";
import { revealProps } from "../utils/reveal";

// Group-level fallback for every notFound() outside /posts (author and tag
// slugs, proposal roleIds). Without it Next renders its own English 404
// outside the app shell. Mirrors posts/not-found.tsx.
export default function PageNotFound() {
  return (
    <div className="flex min-h-[70svh] flex-col items-center justify-center" {...revealProps(0)}>
      <QuietState as="h1" text="Esta página no existe o su enlace cambió." icon={<WarningIcon size={24} />}>
        <Button variant="primary" href="/">Ir al inicio</Button>
      </QuietState>
    </div>
  );
}
