"use client";
import { useState } from "react";
import { api } from "@/client/api";
import { useNotice } from "@/client/notice";
import { useReviewer } from "@/client/reviewer";
import { usePageTitle } from "@/client/use-page-title";

export function Login({ signedIn }: { signedIn: () => Promise<void> }) {
  const { me } = useReviewer();
  const { act } = useNotice();
  const [password, setPassword] = useState("");
  usePageTitle("Sign in");

  const send = act(async () => {
    await api("login", { method: "POST", json: { password } });
    await signedIn();
  });
  return (
    <form className="panel signin stack" onSubmit={send}>
      <img src="/icon.svg" alt="" />
      <div>
        <h1>{me.name ? `Welcome back, ${me.name}` : "Hiring review"}</h1>
        <p className="lead">Enter the password you were given.</p>
      </div>
      <label>
        Password
        <input
          type="password"
          autoComplete="current-password"
          required
          autoFocus
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
      </label>
      <button>Sign in</button>
    </form>
  );
}
