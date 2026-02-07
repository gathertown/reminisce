import React from "react";
import ReactDOM from "react-dom/client";
import { AuthProvider, useAuth } from "./auth";
import App from "./App";
import SearchPage from "./SearchPage";
import EmojisPage from "./EmojisPage";
import LoginPage from "./LoginPage";
import AdminPage from "./AdminPage";

function LoadingSpinner() {
  return (
    <div style={{
      minHeight: "100vh",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      background: "#f8f9fa",
    }}>
      <div style={{
        width: "32px",
        height: "32px",
        border: "3px solid #e5e7eb",
        borderTopColor: "#272DCE",
        borderRadius: "50%",
        animation: "spin 1s linear infinite",
      }} />
      <style>{`
        @keyframes spin {
          to { transform: rotate(360deg); }
        }
      `}</style>
    </div>
  );
}

function Router() {
  const { user, loading } = useAuth();
  const path = window.location.pathname;

  // Login page is always accessible
  if (path === "/login") {
    // If already logged in, redirect to home
    if (!loading && user) {
      window.location.href = "/";
      return null;
    }
    return <LoginPage />;
  }

  // Show loading while checking auth
  if (loading) {
    return <LoadingSpinner />;
  }

  // Redirect to login if not authenticated
  if (!user) {
    const redirectUrl = encodeURIComponent(window.location.pathname + window.location.search);
    window.location.href = `/login?redirect=${redirectUrl}`;
    return null;
  }

  // Admin page - requires admin role
  if (path === "/admin") {
    if (user.role !== "admin") {
      return (
        <div style={{
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontFamily: '"Inter", sans-serif',
        }}>
          <div style={{ textAlign: "center" }}>
            <h1 style={{ fontSize: "24px", color: "#1a1a1a", marginBottom: "8px" }}>Access Denied</h1>
            <p style={{ color: "#666", marginBottom: "24px" }}>You don't have permission to view this page.</p>
            <a href="/" style={{ color: "#272DCE" }}>Go back home</a>
          </div>
        </div>
      );
    }
    return <AdminPage />;
  }

  // Protected routes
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
    <AuthProvider>
      <Router />
    </AuthProvider>
  </React.StrictMode>
);
