"use client";

import { Suspense, useEffect, useState } from "react";
import { signIn } from "next-auth/react";
import { useRouter, useSearchParams } from "next/navigation";

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const callbackUrl = params.get("callbackUrl") ?? "/";
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [hasAzureAd, setHasAzureAd] = useState(false);

  useEffect(() => {
    fetch("/api/auth/providers")
      .then((r) => r.json())
      .then((p) => setHasAzureAd(Boolean(p["azure-ad"])))
      .catch(() => setHasAzureAd(false));
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const result = await signIn("credentials", {
      username,
      password,
      redirect: false
    });
    setBusy(false);
    if (result?.error) {
      setError("Sign-in failed. Check your username and password — accounts lock for 15 minutes after 5 failed attempts.");
      return;
    }
    router.push(callbackUrl);
    router.refresh();
  }

  return (
    <div style={{ maxWidth: 420, margin: "0 auto" }}>
      <h1 className="page-title rise" style={{ marginTop: 72 }}>
        Sign in
      </h1>
      <p className="page-lede rise-2">
        Access requires an account provisioned by your administrator.
      </p>

      {hasAzureAd && (
        <div className="rise-2" style={{ marginBottom: 28 }}>
          <button
            className="btn ghost"
            style={{ width: "100%" }}
            onClick={() => signIn("azure-ad", { callbackUrl })}
            disabled={busy}
          >
            Continue with Microsoft
          </button>
          <div
            className="kicker"
            style={{ textAlign: "center", margin: "20px 0 0" }}
          >
            — or —
          </div>
        </div>
      )}

      <form onSubmit={submit} className="rise-3">
        <div className="field">
          <label className="kicker" htmlFor="username">
            Username
          </label>
          <input
            id="username"
            type="text"
            autoComplete="username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            required
            className="text-input"
          />
        </div>
        <div className="field">
          <label className="kicker" htmlFor="password">
            Password
          </label>
          <input
            id="password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            className="text-input"
          />
        </div>
        {error && (
          <div className="error-box" role="alert">
            {error}
          </div>
        )}
        <button className="btn" style={{ width: "100%" }} disabled={busy}>
          {busy ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
