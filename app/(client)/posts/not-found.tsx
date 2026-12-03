import StatusScreen from "@/app/components/StatusScreen";
import Button from "@/app/components/ui/Button";

// Shown when a song slug doesn't resolve (posts/[slug] calls notFound()).
// Names the song explicitly and links to /biblioteca so members following a
// stale shared link know where to look next.
export default function SongNotFound() {
  return (
    <StatusScreen
      title="Canción no encontrada"
      lede="Esta canción no existe o su enlace cambió."
      detail="Puede que la hayan movido o renombrado. Búscala en la biblioteca."
    >
      <Button variant="primary" size="lg" className="w-full" href="/biblioteca">
        Ir a la biblioteca
      </Button>
    </StatusScreen>
  );
}
