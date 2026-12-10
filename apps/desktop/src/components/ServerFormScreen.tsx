import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  addServer,
  testConnection,
  updateServer,
} from "../lib/tauri";

interface Props {
  mode: "add" | "edit";
  /** Edit mode: the server being edited (URL prefilled). */
  server?: { id: string; api_base_url: string };
  /** Saved: add → the new server id; edit → the edited server id. */
  onSaved: (id: string) => void;
  onClose?: () => void; // re-entry from the main UI: cancel without saving
}

/** Add/edit a server: API base URL + DESKTOP_API_KEY. In edit mode a blank
 * key keeps the existing one. */
export default function ServerFormScreen({ mode, server, onSaved, onClose }: Props) {
  const [apiBaseUrl, setApiBaseUrl] = useState(server?.api_base_url ?? "");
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
      const id =
        mode === "add"
          ? (await addServer(apiBaseUrl, bearerKey)).id
          : await updateServer(
              server!.id,
              apiBaseUrl,
              bearerKey.trim() === "" ? undefined : bearerKey,
            ).then(() => server!.id);
      onSaved(id);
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
          <CardTitle>TG Archive — {mode === "add" ? "Add server" : "Edit server"}</CardTitle>
          <CardDescription>
            Enter the API base URL of the team's deployed Media Archiver server and the
            DESKTOP_API_KEY shared with you (via the team password manager).
            {mode === "edit" &&
              " Leave the key blank to keep the server's current key."}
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
              placeholder={mode === "edit" ? "Leave blank to keep the current key" : undefined}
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
