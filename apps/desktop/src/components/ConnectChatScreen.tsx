import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { connectChat } from "../lib/tauri";
import CodeInput from "./CodeInput";

interface Props {
  /** Saved: the new connection's id. */
  onSaved: (id: string) => void;
  onClose?: () => void; // re-entry from the main UI: cancel without saving
}

/** Connect a chat: server URL + the code the bot posted for `/login`. */
export default function ConnectChatScreen({ onSaved, onClose }: Props) {
  const [apiBaseUrl, setApiBaseUrl] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onConnect = async () => {
    setBusy(true);
    setError(null);
    try {
      onSaved(await connectChat(apiBaseUrl.trim(), code));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto max-w-xl flex flex-col gap-4 py-16">
      <Card>
        <CardHeader>
          <CardTitle>TG Archive — Connect chat</CardTitle>
          <CardDescription>
            Ask a group admin to send /login in the chat. Enter the server address and the
            code the bot posts (valid for 2 minutes).
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="api-base-url">Server</Label>
            <Input
              id="api-base-url"
              type="text"
              placeholder="https://your-app.vercel.app"
              value={apiBaseUrl}
              onChange={(e) => setApiBaseUrl(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label>Verification code</Label>
            <CodeInput onChange={setCode} />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              onClick={() => void onConnect()}
              disabled={busy || apiBaseUrl.trim() === "" || code.length !== 6}
            >
              Connect
            </Button>
            {onClose && (
              <Button variant="outline" onClick={onClose} disabled={busy}>
                Close
              </Button>
            )}
            {error && <Badge variant="destructive">{error}</Badge>}
          </div>
        </CardContent>
      </Card>
    </main>
  );
}
