import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import SearchPage from "./SearchPage";

function Router() {
  const path = window.location.pathname;

  if (path === "/search") {
    return <SearchPage />;
  }

  return <App />;
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Router />
  </React.StrictMode>
);
