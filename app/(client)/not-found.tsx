import StatusScreen from "@/app/components/StatusScreen";
import Button from "@/app/components/ui/Button";

// Group-level fallback for every notFound() inside the client route group
// (author and tag slugs, proposal roleIds, and re-exported by posts/not-found).
// Without it Next renders its own English 404 outside the app shell.
export default function PageNotFound() {
  return (
    <StatusScreen
      title="Página no encontrada"
      lede="Esta página no existe o su enlace cambió."
      detail="Puede que la hayan movido o eliminado. Vuelve al inicio para seguir desde ahí."
    >
      <Button variant="primary" size="lg" className="w-full" href="/">
        Ir al inicio
      </Button>
    </StatusScreen>
  );
}
