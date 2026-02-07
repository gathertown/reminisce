import React, { useState, useEffect } from "react";
import { requestMagicLink } from "./api";

type LoginState = "email" | "sent" | "error";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<LoginState>("email");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Check for error in URL params
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const errorParam = params.get("error");
    if (errorParam) {
      const messages: Record<string, string> = {
        invalid_token: "Invalid or missing link. Please request a new one.",
        token_used: "This link has already been used. Please request a new one.",
        token_expired: "This link has expired. Please request a new one.",
        user_not_found: "User not found. Please contact an administrator.",
        server_error: "Something went wrong. Please try again.",
      };
      setError(messages[errorParam] || "An error occurred.");
    }
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || submitting) return;

    setSubmitting(true);
    setError(null);

    const result = await requestMagicLink(email.trim());

    if (result.success) {
      setState("sent");
    } else {
      setError(result.error || "Failed to send magic link");
    }

    setSubmitting(false);
  };

  return (
    <div style={styles.container}>
      <div style={styles.card}>
        <h1 style={styles.title}>Reminisce</h1>

        {state === "email" && (
          <>
            <p style={styles.subtitle}>Sign in with your email</p>

            {error && <div style={styles.error}>{error}</div>}

            <form onSubmit={handleSubmit} style={styles.form}>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@company.com"
                style={styles.input}
                autoFocus
                disabled={submitting}
              />
              <button
                type="submit"
                style={{
                  ...styles.button,
                  opacity: submitting ? 0.7 : 1,
                }}
                disabled={submitting || !email.trim()}
              >
                {submitting ? "Sending..." : "Send magic link"}
              </button>
            </form>
          </>
        )}

        {state === "sent" && (
          <div style={styles.sentContainer}>
            <div style={styles.checkmark}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
                <polyline points="22 4 12 14.01 9 11.01" />
              </svg>
            </div>
            <h2 style={styles.sentTitle}>Check your email</h2>
            <p style={styles.sentText}>
              We sent a sign-in link to <strong>{email}</strong>
            </p>
            <p style={styles.sentSubtext}>
              The link will expire in 15 minutes.
            </p>
            <button
              onClick={() => {
                setState("email");
                setEmail("");
              }}
              style={styles.linkButton}
            >
              Use a different email
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

const styles: { [key: string]: React.CSSProperties } = {
  container: {
    minHeight: "100vh",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    background: "#f8f9fa",
    padding: "20px",
  },
  card: {
    background: "white",
    borderRadius: "12px",
    padding: "48px",
    width: "100%",
    maxWidth: "400px",
    boxShadow: "0 4px 24px rgba(0, 0, 0, 0.08)",
  },
  title: {
    fontSize: "42px",
    fontWeight: 400,
    fontFamily: '"Sacramento", cursive',
    color: "#272DCE",
    margin: "0 0 8px 0",
    textAlign: "center" as const,
  },
  subtitle: {
    fontSize: "16px",
    color: "#666",
    margin: "0 0 32px 0",
    textAlign: "center" as const,
  },
  form: {
    display: "flex",
    flexDirection: "column" as const,
    gap: "16px",
  },
  input: {
    padding: "14px 16px",
    fontSize: "16px",
    border: "1px solid #ddd",
    borderRadius: "8px",
    outline: "none",
    fontFamily: '"Inter", sans-serif',
    transition: "border-color 0.15s",
  },
  button: {
    padding: "14px 24px",
    fontSize: "16px",
    fontWeight: 500,
    fontFamily: '"Inter", sans-serif',
    background: "#272DCE",
    color: "white",
    border: "none",
    borderRadius: "8px",
    cursor: "pointer",
    transition: "opacity 0.15s",
  },
  error: {
    padding: "12px 16px",
    marginBottom: "16px",
    background: "#fef2f2",
    border: "1px solid #fecaca",
    borderRadius: "8px",
    color: "#b91c1c",
    fontSize: "14px",
  },
  sentContainer: {
    textAlign: "center" as const,
  },
  checkmark: {
    width: "64px",
    height: "64px",
    margin: "0 auto 24px",
    color: "#22c55e",
  },
  sentTitle: {
    fontSize: "24px",
    fontWeight: 600,
    fontFamily: '"Inter", sans-serif',
    color: "#1a1a1a",
    margin: "0 0 12px 0",
  },
  sentText: {
    fontSize: "16px",
    color: "#444",
    margin: "0 0 8px 0",
    lineHeight: 1.5,
  },
  sentSubtext: {
    fontSize: "14px",
    color: "#888",
    margin: "0 0 24px 0",
  },
  linkButton: {
    background: "none",
    border: "none",
    color: "#272DCE",
    fontSize: "14px",
    fontFamily: '"Inter", sans-serif',
    cursor: "pointer",
    textDecoration: "underline",
  },
};
