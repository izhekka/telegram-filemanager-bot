import { useState } from "react";
import {
  connectEngine,
  getSettingsView,
  saveSettings,
  testConnection,
} from "../lib/tauri";

interface Props {
  onConfigured: (view: { configured: boolean; api_base_url: string | null }) => void;
  onClose?: () => void; // re-entry from the main UI: cancel without saving
}

export default function SettingsScreen({ onConfigured, onClose }: Props) {
  const [apiBaseUrl, setApiBaseUrl] = useState("");
  const [bearerKey, setBearerKey] = useState("");
  const [testState, setTestState] = useState<"idle" | "ok" | "fail">("idle");
  const [testError, setTestError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const onTest = async () => {
    setBusy(true);
    setTestState("idle");
    setTestError(null);
    try {
      await testConnection(apiBaseUrl, bearerKey);
      setTestState("ok");
    } catch (e) {
      setTestState("fail");
      setTestError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const onSave = async () => {
    setBusy(true);
    setSaveError(null);
    try {
      await saveSettings(apiBaseUrl, bearerKey);
      await connectEngine();
      onConfigured(await getSettingsView());
    } catch (e) {
      setSaveError(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="container">
      <h1>TG Archive — Settings</h1>
      <p className="muted">
        Enter the API base URL of the team's deployed Media Archiver server and the
        DESKTOP_API_KEY shared with you (via the team password manager).
      </p>
      <label>
        API base URL
        <input
          type="text"
          placeholder="https://your-app.vercel.app"
          value={apiBaseUrl}
          onChange={(e) => setApiBaseUrl(e.target.value)}
        />
      </label>
      <label>
        API key
        <input
          type="password"
          value={bearerKey}
          onChange={(e) => setBearerKey(e.target.value)}
        />
      </label>
      <div className="actions">
        <button onClick={() => void onTest()} disabled={busy}>
          Test connection
        </button>
        {testState === "ok" && <span className="badge ok">✓</span>}
        {testState === "fail" && <span className="badge unavail">✗ {testError}</span>}
        <button onClick={() => void onSave()} disabled={busy}>
          Save
        </button>
        {onClose && (
          <button onClick={onClose} disabled={busy}>
            Close
          </button>
        )}
        {saveError && <span className="badge unavail">{saveError}</span>}
      </div>
    </main>
  );
}
