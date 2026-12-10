import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { AppShell } from "./AppShell.js";
import { ReaderWindowApp } from "./ReaderWindowApp.js";
import "./styles.css";

const params = new URLSearchParams(window.location.search);
const view = params.get("view");
const bookId = params.get("bookId")?.trim() ?? "";
const isReaderWindow = view === "reader" && bookId.length > 0;

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>{isReaderWindow ? <ReaderWindowApp bookId={bookId} /> : <AppShell />}</StrictMode>,
  );
}
