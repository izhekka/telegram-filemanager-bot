import React from "react";
import ReactDOM from "react-dom/client";
import "./index.css";
import App from "./App";
import { installMockRuntime } from "./mocks/mockRuntime";

// Dark-only app: force the .dark class so registry components' dark:
// variants apply regardless of the OS color scheme.
document.documentElement.classList.add("dark");

// Dev-only: `?mock=1` runs the full UI in a plain browser with a seeded
// catalog and fake download events. Synchronous, before render, so the first
// mount-time invoke is already mocked; inert in Tauri builds.
if (new URLSearchParams(window.location.search).has("mock")) {
  installMockRuntime();
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
