import "@fontsource-variable/sofia-sans-semi-condensed/wght.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { savedSound } from "./saved.ts";
import { listenForGestures, setSound } from "./sound.ts";
import "./style.css";

setSound(savedSound());
listenForGestures();

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
