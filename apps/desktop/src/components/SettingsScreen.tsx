import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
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
    <main className="mx-auto max-w-xl flex flex-col gap-4 py-16">
      <Card>
        <CardHeader>
          <CardTitle>TG Archive — Settings</CardTitle>
          <CardDescription>
            Enter the API base URL of the team's deployed Media Archiver server and the
            DESKTOP_API_KEY shared with you (via the team password manager).
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="api-base-url">API base URL</Label>
            <Input
              id="api-base-url"
              type="text"
              placeholder="https://your-app.vercel.app"
              value={apiBaseUrl}
              onChange={(e) => setApiBaseUrl(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="api-key">API key</Label>
            <Input
              id="api-key"
              type="password"
              value={bearerKey}
              onChange={(e) => setBearerKey(e.target.value)}
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => void onTest()} disabled={busy}>
              Test connection
            </Button>
            {testState === "ok" && <Badge>✓</Badge>}
            {testState === "fail" && (
              <Badge variant="destructive">✗ {testError}</Badge>
            )}
            <Button onClick={() => void onSave()} disabled={busy}>
              Save
            </Button>
            {onClose && (
              <Button variant="outline" onClick={onClose} disabled={busy}>
                Close
              </Button>
            )}
            {saveError && <Badge variant="destructive">{saveError}</Badge>}
          </div>
        </CardContent>
      </Card>
    </main>
  );
}
