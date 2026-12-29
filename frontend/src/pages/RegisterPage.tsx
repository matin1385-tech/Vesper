import React, { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useApp } from '../context/AppContext';

export const RegisterPage: React.FC = () => {
  const { user, register } = useApp();
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password1, setPassword1] = useState('');
  const [password2, setPassword2] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();

  if (user) {
    return <Navigate to="/" replace />;
  }

  const mismatch = password2.length > 0 && password1 !== password2;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password1 !== password2) {
      setError("Passwords don't match. Type the same password again.");
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await register(username, email, password1, password2);
      navigate('/', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed.');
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
        noValidate
      >
        <h1 className="h3 mb-4">Create your account</h1>

        {error && (
          <div className="alert alert-danger py-2 mb-3" role="alert">
            {error}
          </div>
        )}

        <label className="form-label" htmlFor="ru">
          Username
        </label>
        <input
          className="form-control mb-3"
          id="ru"
          name="username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          required
        />

        <label className="form-label" htmlFor="re">
          Email
        </label>
        <input
          className="form-control mb-3"
          id="re"
          name="email"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />

        <label className="form-label" htmlFor="r1">
          Password
        </label>
        <input
          className="form-control mb-3"
          id="r1"
          name="password1"
          type="password"
          value={password1}
          onChange={(e) => setPassword1(e.target.value)}
          required
        />

        <label className="form-label" htmlFor="r2">
          Confirm Password
        </label>
        <input
          className={`form-control${mismatch ? ' is-invalid' : ' mb-4'}`}
          id="r2"
          name="password2"
          type="password"
          value={password2}
          onChange={(e) => setPassword2(e.target.value)}
          required
        />
        {mismatch && (
          <div className="invalid-feedback mb-3 d-block">
            Passwords don&apos;t match. Type the same password again.
          </div>
        )}

        <button type="submit" className="btn-x sun w-100" disabled={busy}>
          {busy ? 'Creating account…' : 'Register'}
        </button>

        <p className="text-center mt-3 mb-0">
          Have an account? <Link to="/login">Login</Link>
        </p>
      </form>
    </section>
  );
};
