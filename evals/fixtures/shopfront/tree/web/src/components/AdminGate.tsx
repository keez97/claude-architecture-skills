import { FormEvent, ReactNode, useState } from 'react';
import { getAdminToken, setAdminToken } from '../lib/adminToken';
import { AdminNav } from './AdminNav';

interface Props {
  title: string;
  children: ReactNode;
}

// Wraps every admin page: asks for the admin token once per tab, then shows
// the page under the admin navigation.
export function AdminGate({ title, children }: Props) {
  const [signedIn, setSignedIn] = useState(() => getAdminToken() !== null);
  const [token, setToken] = useState('');

  function submit(event: FormEvent) {
    event.preventDefault();
    if (token.trim().length > 0) {
      setAdminToken(token);
      setSignedIn(true);
    }
  }

  if (!signedIn) {
    return (
      <form className="admin-sign-in" onSubmit={submit}>
        <h1>Shop admin</h1>
        <label className="field">
          <span>Admin token</span>
          <input type="password" value={token} autoComplete="off" onChange={(event) => setToken(event.target.value)} />
        </label>
        <button type="submit">Continue</button>
      </form>
    );
  }

  return (
    <section className="admin">
      <AdminNav />
      <h1>{title}</h1>
      {children}
    </section>
  );
}
