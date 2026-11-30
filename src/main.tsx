import React from "react";
import ReactDOM from "react-dom/client";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import App from "./App";
import { DesktopAutoUpdate } from "./components/settings/DesktopAutoUpdate";
import { AuthGate } from "./components/auth/AuthGate";
import { OfflineSyncIndicator } from "./components/common/OfflineSyncIndicator";
import { MiniPlanner } from "./components/app/MiniPlanner";
import "./styles/globals.css";
import { initializeTheme } from "./lib/theme";
import { markStartup } from "./lib/perf";

markStartup("js-start");
initializeTheme();
const mini = isTauri() && getCurrentWindow().label === "mini";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {mini ? <MiniPlanner /> : <>
      <AuthGate>{(logout) => <><App onLogout={logout} /><OfflineSyncIndicator /></>}</AuthGate>
      <DesktopAutoUpdate />
    </>}
  </React.StrictMode>,
);
