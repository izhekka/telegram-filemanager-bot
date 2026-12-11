import { type ReactNode, useEffect, useState } from "react";
import { getSettingsView } from "../lib/tauri";
import ConnectChatScreen from "./ConnectChatScreen";

interface Props {
  children: ReactNode;
}

/** First-run gate: no chat connected => only the Connect chat screen renders. */
export default function FirstRunGate({ children }: Props) {
  const [configured, setConfigured] = useState<boolean | null>(null);

  useEffect(() => {
    let cancelled = false;
    void getSettingsView()
      .then((view) => {
        if (!cancelled) setConfigured(view.configured);
      })
      .catch(() => {
        if (!cancelled) setConfigured(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (configured === null) {
    return (
      <main className="mx-auto max-w-xl py-16 text-center">
        <p className="text-muted-foreground">Loading…</p>
      </main>
    );
  }
  if (configured === false) {
    return (
      <ConnectChatScreen onSaved={() => setConfigured(true)} />
    );
  }
  return <>{children}</>;
}
