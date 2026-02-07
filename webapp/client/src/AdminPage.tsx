import React, { useState, useEffect } from "react";
import { useAuth } from "./auth";
import {
  fetchUsers,
  inviteUser,
  updateUserRole,
  deleteUser,
  resendInvite,
  getAllowedDomains,
  setAllowedDomains,
  type AuthUserFull,
} from "./api";

export default function AdminPage() {
  const { user: currentUser, logout } = useAuth();
  const [users, setUsers] = useState<AuthUserFull[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Invite form state
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"viewer" | "admin">("viewer");
  const [inviting, setInviting] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [inviteSuccess, setInviteSuccess] = useState(false);

  // Action states
  const [updatingId, setUpdatingId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [resendingId, setResendingId] = useState<number | null>(null);

  // Allowed domains state
  const [allowedDomains, setAllowedDomainsState] = useState<string[]>([]);
  const [newDomain, setNewDomain] = useState("");
  const [savingDomains, setSavingDomains] = useState(false);

  useEffect(() => {
    loadUsers();
    loadAllowedDomains();
  }, []);

  async function loadUsers() {
    try {
      const data = await fetchUsers();
      setUsers(data);
    } catch (err) {
      setError("Failed to load users");
    } finally {
      setLoading(false);
    }
  }

  async function loadAllowedDomains() {
    try {
      const domains = await getAllowedDomains();
      setAllowedDomainsState(domains);
    } catch (err) {
      console.error("Failed to load allowed domains:", err);
    }
  }

  async function handleAddDomain(e: React.FormEvent) {
    e.preventDefault();
    const domain = newDomain.toLowerCase().trim();
    if (!domain || allowedDomains.includes(domain)) return;

    setSavingDomains(true);
    try {
      const updated = await setAllowedDomains([...allowedDomains, domain]);
      setAllowedDomainsState(updated);
      setNewDomain("");
    } catch (err) {
      alert(err instanceof Error ? err.message : "Failed to add domain");
    } finally {
      setSavingDomains(false);
    }
  }

  async function handleRemoveDomain(domain: string) {
    setSavingDomains(true);
    try {
      const updated = await setAllowedDomains(allowedDomains.filter(d => d !== domain));
      setAllowedDomainsState(updated);
    } catch (err) {
      alert(err instanceof Error ? err.message : "Failed to remove domain");
    } finally {
      setSavingDomains(false);
    }
  }

  async function handleInvite(e: React.FormEvent) {
    e.preventDefault();
    if (!inviteEmail.trim() || inviting) return;

    setInviting(true);
    setInviteError(null);
    setInviteSuccess(false);

    try {
      const newUser = await inviteUser(inviteEmail.trim(), inviteRole);
      setUsers([newUser, ...users]);
      setInviteEmail("");
      setInviteRole("viewer");
      setInviteSuccess(true);
      setTimeout(() => setInviteSuccess(false), 3000);
    } catch (err) {
      setInviteError(err instanceof Error ? err.message : "Failed to invite user");
    } finally {
      setInviting(false);
    }
  }

  async function handleRoleChange(userId: number, newRole: "viewer" | "admin") {
    setUpdatingId(userId);
    try {
      const updated = await updateUserRole(userId, newRole);
      setUsers(users.map((u) => (u.id === userId ? updated : u)));
    } catch (err) {
      alert(err instanceof Error ? err.message : "Failed to update role");
    } finally {
      setUpdatingId(null);
    }
  }

  async function handleDelete(userId: number) {
    const user = users.find((u) => u.id === userId);
    if (!user) return;

    if (!confirm(`Are you sure you want to remove ${user.email}?`)) return;

    setDeletingId(userId);
    try {
      await deleteUser(userId);
      setUsers(users.filter((u) => u.id !== userId));
    } catch (err) {
      alert(err instanceof Error ? err.message : "Failed to delete user");
    } finally {
      setDeletingId(null);
    }
  }

  async function handleResendInvite(userId: number) {
    setResendingId(userId);
    try {
      await resendInvite(userId);
      alert("Invite sent!");
    } catch (err) {
      alert(err instanceof Error ? err.message : "Failed to resend invite");
    } finally {
      setResendingId(null);
    }
  }

  if (loading) {
    return (
      <div style={styles.container}>
        <div style={styles.loading}>Loading...</div>
      </div>
    );
  }

  return (
    <div style={styles.container}>
      <header style={styles.header}>
        <div style={styles.headerLeft}>
          <a href="/" style={styles.backLink}>&larr; Back</a>
          <h1 style={styles.title}>User Management</h1>
        </div>
        <div style={styles.headerRight}>
          <span style={styles.userEmail}>{currentUser?.email}</span>
          <button onClick={logout} style={styles.logoutButton}>Sign out</button>
        </div>
      </header>

      <main style={styles.main}>
        {/* Allowed domains */}
        <div style={styles.inviteSection}>
          <h2 style={styles.sectionTitle}>Allowed domains</h2>
          <p style={styles.helpText}>
            Anyone with an email from these domains can sign in and get viewer access automatically.
          </p>
          <div style={styles.domainList}>
            {allowedDomains.map((domain) => (
              <div key={domain} style={styles.domainTag}>
                <span>@{domain}</span>
                <button
                  onClick={() => handleRemoveDomain(domain)}
                  style={styles.domainRemove}
                  disabled={savingDomains}
                >
                  &times;
                </button>
              </div>
            ))}
          </div>
          <form onSubmit={handleAddDomain} style={styles.domainForm}>
            <input
              type="text"
              value={newDomain}
              onChange={(e) => setNewDomain(e.target.value)}
              placeholder="example.com"
              style={styles.input}
              disabled={savingDomains}
            />
            <button
              type="submit"
              style={{ ...styles.button, ...styles.secondaryButton, opacity: savingDomains ? 0.7 : 1 }}
              disabled={savingDomains || !newDomain.trim()}
            >
              Add domain
            </button>
          </form>
        </div>

        {/* Invite form */}
        <div style={styles.inviteSection}>
          <h2 style={styles.sectionTitle}>Invite new user</h2>
          <form onSubmit={handleInvite} style={styles.inviteForm}>
            <input
              type="email"
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder="email@company.com"
              style={styles.input}
              disabled={inviting}
            />
            <select
              value={inviteRole}
              onChange={(e) => setInviteRole(e.target.value as "viewer" | "admin")}
              style={styles.select}
              disabled={inviting}
            >
              <option value="viewer">Viewer</option>
              <option value="admin">Admin</option>
            </select>
            <button
              type="submit"
              style={{ ...styles.button, opacity: inviting ? 0.7 : 1 }}
              disabled={inviting || !inviteEmail.trim()}
            >
              {inviting ? "Inviting..." : "Send invite"}
            </button>
          </form>
          {inviteError && <div style={styles.error}>{inviteError}</div>}
          {inviteSuccess && <div style={styles.success}>Invite sent!</div>}
        </div>

        {/* Users list */}
        <div style={styles.usersSection}>
          <h2 style={styles.sectionTitle}>Users ({users.length})</h2>
          {error && <div style={styles.error}>{error}</div>}

          <table style={styles.table}>
            <thead>
              <tr>
                <th style={styles.th}>Email</th>
                <th style={styles.th}>Role</th>
                <th style={styles.th}>Added</th>
                <th style={styles.th}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {users.map((user) => {
                const isCurrentUser = user.id === currentUser?.id;
                const isUpdating = updatingId === user.id;
                const isDeleting = deletingId === user.id;
                const isResending = resendingId === user.id;

                return (
                  <tr
                    key={user.id}
                    style={isCurrentUser ? styles.currentUserRow : undefined}
                  >
                    <td style={styles.td}>
                      {user.email}
                      {isCurrentUser && <span style={styles.youBadge}>you</span>}
                    </td>
                    <td style={styles.td}>
                      <select
                        value={user.role}
                        onChange={(e) => handleRoleChange(user.id, e.target.value as "viewer" | "admin")}
                        style={styles.roleSelect}
                        disabled={isCurrentUser || isUpdating}
                      >
                        <option value="viewer">Viewer</option>
                        <option value="admin">Admin</option>
                      </select>
                    </td>
                    <td style={styles.td}>
                      {new Date(user.created_at).toLocaleDateString()}
                    </td>
                    <td style={styles.td}>
                      <div style={styles.actions}>
                        <button
                          onClick={() => handleResendInvite(user.id)}
                          style={styles.actionButton}
                          disabled={isResending}
                        >
                          {isResending ? "..." : "Resend invite"}
                        </button>
                        <button
                          onClick={() => handleDelete(user.id)}
                          style={{
                            ...styles.actionButton,
                            ...styles.deleteButton,
                            visibility: isCurrentUser ? "hidden" : "visible",
                          }}
                          disabled={isCurrentUser || isDeleting}
                        >
                          {isDeleting ? "..." : "Remove"}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </main>
    </div>
  );
}

const styles: { [key: string]: React.CSSProperties } = {
  container: {
    minHeight: "100vh",
    background: "#f8f9fa",
  },
  loading: {
    padding: "48px",
    textAlign: "center" as const,
    color: "#666",
  },
  header: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    padding: "16px 32px",
    background: "white",
    borderBottom: "1px solid #e5e7eb",
  },
  headerLeft: {
    display: "flex",
    alignItems: "center",
    gap: "24px",
  },
  headerRight: {
    display: "flex",
    alignItems: "center",
    gap: "16px",
  },
  backLink: {
    color: "#666",
    textDecoration: "none",
    fontSize: "14px",
    fontFamily: '"Inter", sans-serif',
  },
  title: {
    fontSize: "24px",
    fontWeight: 600,
    fontFamily: '"Inter", sans-serif',
    margin: 0,
    color: "#1a1a1a",
  },
  userEmail: {
    fontSize: "14px",
    color: "#666",
    fontFamily: '"Inter", sans-serif',
  },
  logoutButton: {
    padding: "8px 16px",
    fontSize: "14px",
    fontFamily: '"Inter", sans-serif',
    background: "none",
    border: "1px solid #ddd",
    borderRadius: "6px",
    cursor: "pointer",
    color: "#666",
  },
  main: {
    maxWidth: "900px",
    margin: "0 auto",
    padding: "32px",
  },
  inviteSection: {
    background: "white",
    borderRadius: "8px",
    padding: "24px",
    marginBottom: "24px",
    border: "1px solid #e5e7eb",
  },
  sectionTitle: {
    fontSize: "18px",
    fontWeight: 600,
    fontFamily: '"Inter", sans-serif',
    margin: "0 0 16px 0",
    color: "#1a1a1a",
  },
  inviteForm: {
    display: "flex",
    gap: "12px",
    flexWrap: "wrap" as const,
  },
  input: {
    flex: "1 1 250px",
    padding: "10px 14px",
    fontSize: "14px",
    border: "1px solid #ddd",
    borderRadius: "6px",
    outline: "none",
    fontFamily: '"Inter", sans-serif',
  },
  select: {
    padding: "10px 14px",
    fontSize: "14px",
    border: "1px solid #ddd",
    borderRadius: "6px",
    outline: "none",
    fontFamily: '"Inter", sans-serif',
    background: "white",
  },
  button: {
    padding: "10px 20px",
    fontSize: "14px",
    fontWeight: 500,
    fontFamily: '"Inter", sans-serif',
    background: "#272DCE",
    color: "white",
    border: "none",
    borderRadius: "6px",
    cursor: "pointer",
  },
  error: {
    marginTop: "12px",
    padding: "10px 14px",
    background: "#fef2f2",
    border: "1px solid #fecaca",
    borderRadius: "6px",
    color: "#b91c1c",
    fontSize: "14px",
  },
  success: {
    marginTop: "12px",
    padding: "10px 14px",
    background: "#f0fdf4",
    border: "1px solid #bbf7d0",
    borderRadius: "6px",
    color: "#166534",
    fontSize: "14px",
  },
  usersSection: {
    background: "white",
    borderRadius: "8px",
    padding: "24px",
    border: "1px solid #e5e7eb",
  },
  table: {
    width: "100%",
    borderCollapse: "collapse" as const,
  },
  th: {
    textAlign: "left" as const,
    padding: "12px 16px",
    fontSize: "12px",
    fontWeight: 600,
    fontFamily: '"Inter", sans-serif',
    color: "#666",
    textTransform: "uppercase" as const,
    letterSpacing: "0.5px",
    borderBottom: "1px solid #e5e7eb",
  },
  td: {
    padding: "16px",
    fontSize: "14px",
    fontFamily: '"Inter", sans-serif',
    color: "#1a1a1a",
    borderBottom: "1px solid #f3f4f6",
  },
  currentUserRow: {
    background: "#f8fafc",
  },
  youBadge: {
    marginLeft: "8px",
    padding: "2px 8px",
    fontSize: "11px",
    fontWeight: 500,
    background: "#272DCE",
    color: "white",
    borderRadius: "4px",
  },
  roleSelect: {
    padding: "6px 10px",
    fontSize: "14px",
    border: "1px solid #ddd",
    borderRadius: "4px",
    outline: "none",
    fontFamily: '"Inter", sans-serif',
    background: "white",
  },
  actions: {
    display: "flex",
    gap: "8px",
  },
  actionButton: {
    padding: "6px 12px",
    fontSize: "13px",
    fontFamily: '"Inter", sans-serif',
    background: "none",
    border: "1px solid #ddd",
    borderRadius: "4px",
    cursor: "pointer",
    color: "#666",
  },
  deleteButton: {
    color: "#b91c1c",
    borderColor: "#fecaca",
  },
  helpText: {
    fontSize: "14px",
    color: "#666",
    margin: "0 0 16px 0",
  },
  domainList: {
    display: "flex",
    flexWrap: "wrap" as const,
    gap: "8px",
    marginBottom: "16px",
  },
  domainTag: {
    display: "flex",
    alignItems: "center",
    gap: "6px",
    padding: "6px 10px",
    background: "#f3f4f6",
    borderRadius: "6px",
    fontSize: "14px",
    fontFamily: '"Inter", sans-serif',
  },
  domainRemove: {
    background: "none",
    border: "none",
    fontSize: "18px",
    color: "#666",
    cursor: "pointer",
    padding: "0 2px",
    lineHeight: 1,
  },
  domainForm: {
    display: "flex",
    gap: "12px",
  },
  secondaryButton: {
    background: "white",
    color: "#272DCE",
    border: "1px solid #272DCE",
  },
};
