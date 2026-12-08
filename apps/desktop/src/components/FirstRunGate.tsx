import { type ReactNode, useEffect, useState } from "react";
import { getSettingsView } from "../lib/tauri";
import SettingsScreen from "./SettingsScreen";

interface Props {
  children: ReactNode;
}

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
    return <main className="container"><p className="muted">Loading…</p></main>;
  }
  if (configured === false) {
    return <SettingsScreen onConfigured={() => setConfigured(true)} />;
  }
  return <>{children}</>;
}
