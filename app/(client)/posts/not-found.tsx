import Button from "../../components/ui/Button";
import QuietState from "@/app/components/ui/QuietState";
import { MusicNoteIcon } from "@/app/components/ui/icons";
import { revealProps } from "../../utils/reveal";

// Shown when a song slug doesn't resolve (posts/[slug] calls notFound()).
// On-brand, Spanish fallback matching the client error boundary.
export default function SongNotFound() {
  return (
    <div className="flex min-h-[70svh] flex-col items-center justify-center" {...revealProps(0)}>
      <QuietState as="h1" text="Esta canción no existe o su enlace cambió." icon={<MusicNoteIcon size={24} />}>
        <Button variant="primary" href="/biblioteca">Ir a la biblioteca</Button>
      </QuietState>
    </div>
  );
}
