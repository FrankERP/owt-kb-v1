"use client";

// The assistant's button in the top bar, below `lg`: beside the avatar it covers nothing, and it
// stays in reach because the bar is sticky. The panel it opens belongs to `AssistantBubble`.

import { useEffect } from "react";
import Button from "@/app/components/ui/Button";
import { holdTopBar, toggleAssistant, useAssistantDock, useAssistantEligible } from "./assistantDock";
import { ChatIcon } from "./ChatIcon";

export default function AssistantTopButton() {
  return useAssistantEligible() ? <TopButton /> : null;
}

function TopButton() {
  const { open } = useAssistantDock();
  useEffect(() => holdTopBar(), []);
  return (
    <Button
      variant="icon"
      onClick={(e) => toggleAssistant(e.currentTarget)}
      aria-label={open ? "Cerrar el asistente" : "Abrir el asistente"}
      aria-expanded={open}
      className="lg:hidden"
    >
      <ChatIcon size={22} />
    </Button>
  );
}
