import React, { useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useApp } from '../context/AppContext';

export const LoginPage: React.FC = () => {
  const { user, login } = useApp();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const [params] = useSearchParams();

  if (user) {
    return <Navigate to="/" replace />;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await login(username, password);
      const next = params.get('next');
      navigate(next && next.startsWith('/') ? next : '/', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section>
      <form
        className="glass p-4 p-md-5 mx-auto"
        style={{ maxWidth: 440 }}
        onSubmit={handleSubmit}
      >
        <h1 className="h3 mb-4">Welcome back</h1>

        {error && (
          <div className="alert alert-danger py-2 mb-3" role="alert">
            {error}
          </div>
        )}

        <label className="form-label" htmlFor="u">
          Username or Email
        </label>
        <input
          className="form-control mb-3"
          id="u"
          name="username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          required
        />

        <label className="form-label" htmlFor="p">
          Password
        </label>
        <input
          className="form-control mb-4"
          id="p"
          name="password"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />

        <button type="submit" className="btn-x sun w-100" disabled={busy}>
          {busy ? 'Signing in…' : 'Login'}
        </button>

        <p className="text-center mt-3 mb-0">
          New here? <Link to="/register">Register</Link>
        </p>
      </form>
    </section>
  );
};
