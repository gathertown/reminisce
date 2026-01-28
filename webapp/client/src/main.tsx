import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import SearchPage from "./SearchPage";
import EmojisPage from "./EmojisPage";

function Router() {
  const path = window.location.pathname;

  if (path === "/search") {
    return <SearchPage />;
  }

  if (path === "/emojis") {
    return <EmojisPage />;
  }

  return <App />;
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Router />
  </React.StrictMode>
);
