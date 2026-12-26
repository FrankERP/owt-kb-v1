"use client";
// «Copiar enlace» where a service is shown: its one address (`serviceLink.ts`), whole, ready for a chat.
import Button from "../ui/Button";
import { useToast } from "../ui/Toast";
import { CopyIcon } from "../ui/icons";

export default function CopyLinkButton({ path, className }: { path: string; className?: string }) {
  const { toast } = useToast();
  return (
    <Button
      variant="ghost"
      size="sm"
      className={className}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(`${window.location.origin}${path}`);
          toast({ message: "Enlace copiado", tone: "ok" });
        } catch {
          // No permission, an insecure origin or no clipboard: said, never a false «copiado».
          toast({ message: "No se pudo copiar", tone: "error" });
        }
      }}
    >
      <CopyIcon size={14} />
      Copiar enlace
    </Button>
  );
}
