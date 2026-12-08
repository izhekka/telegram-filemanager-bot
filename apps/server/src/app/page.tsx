export default function Home() {
  return (
    <main style={{ fontFamily: "system-ui, sans-serif", padding: "2rem", maxWidth: "40rem" }}>
      <h1>Telegram Media Archiver</h1>
      <p>
        This deployment is an API only. The desktop app calls{" "}
        <code>/api/files</code> and <code>/api/config</code>; Telegram sends
        updates to <code>/api/webhook</code>.
      </p>
    </main>
  );
}
