import React, { useState } from 'react';
import { api } from '../services/api.js';

export default function LoginPage({ onSuccess }) {
  const initialEmail = (() => {
    try {
      return localStorage.getItem('dw_remember_email') || '';
    } catch {
      return '';
    }
  })();

  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(Boolean(initialEmail));
  const [showPw, setShowPw] = useState(false);
  const [showForgot, setShowForgot] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    const cleanEmail = email.trim();
    if (!cleanEmail || !password) {
      setError('Please enter both your username or work email and password.');
      return;
    }

    setSubmitting(true);
    try {
      const data = await api.post('/api/auth/login', { email: cleanEmail, password });
      try {
        if (remember) localStorage.setItem('dw_remember_email', cleanEmail);
        else localStorage.removeItem('dw_remember_email');
      } catch {
        /* ignore */
      }
      onSuccess(data.user);
    } catch (err) {
      setError(err.message || 'Sign in failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth-split">
      {/* LEFT PANEL: AUTHENTICATION (44%) */}
      <section className="auth-left" aria-label="Sign in">
        <header className="auth-brand">
          <img
            src="/assets/delisle-walwyn-logo.jpg"
            alt="Delisle Walwyn St. Maarten"
            className="auth-brand-logo"
          />
          <div className="auth-brand-copy">
            <span className="auth-brand-title">DELISLE WALWYN</span>
            <span className="auth-brand-sub">Port Services</span>
          </div>
        </header>

        <main className="auth-form-wrap">
          <h1 className="auth-heading">Welcome back.</h1>
          <p className="auth-desc">Access your port operations workspace.</p>

          {error ? (
            <div className="info-banner error" role="alert" style={{ marginBottom: 18 }}>
              {error}
            </div>
          ) : null}

          <form onSubmit={handleSubmit} noValidate>
            <div className="auth-field">
              <label className="auth-label" htmlFor="login-email">
                Username or Work Email
              </label>
              <input
                className="auth-input"
                id="login-email"
                name="email"
                type="text"
                autoComplete="username"
                placeholder="Enter username or email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>

            <div className="auth-field">
              <label className="auth-label" htmlFor="login-password">
                Password
              </label>
              <div className="auth-input-wrap">
                <input
                  className="auth-input pw"
                  id="login-password"
                  name="password"
                  type={showPw ? 'text' : 'password'}
                  autoComplete="current-password"
                  placeholder="Enter your password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
                <button
                  type="button"
                  className="auth-pw-toggle"
                  aria-label={showPw ? 'Hide password' : 'Show password'}
                  aria-pressed={showPw}
                  onClick={() => setShowPw((prev) => !prev)}
                >
                  {showPw ? 'Hide' : 'Show'}
                </button>
              </div>
            </div>

            <div className="auth-meta-row">
              <label className="auth-remember">
                <input
                  type="checkbox"
                  checked={remember}
                  onChange={(e) => setRemember(e.target.checked)}
                />
                <span>Remember me</span>
              </label>
              <button
                type="button"
                className="auth-forgot"
                onClick={() => setShowForgot((prev) => !prev)}
              >
                Forgot password?
              </button>
            </div>

            <button type="submit" className="auth-submit" disabled={submitting}>
              {submitting ? 'Signing in...' : 'Sign in'}
            </button>

            {showForgot ? (
              <div className="auth-note">
                Password resets are managed by your Port Operations administrator. Contact your internal IT desk to request access recovery.
              </div>
            ) : null}
          </form>
        </main>

        <footer className="auth-left-footer">
          Secure access for authorized personnel.
        </footer>
      </section>

      {/* RIGHT PANEL: TYPOGRAPHIC BRAND EXPERIENCE (56%) */}
      <aside className="auth-right" aria-label="Port Operations overview">
        <div className="auth-geo-line" aria-hidden="true" />

        <div className="auth-right-inner">
          <div className="auth-eyebrow">Port Operations</div>

          <h2 className="auth-display">
            Connecting people.
            <br />
            Simplifying <span>port operations.</span>
          </h2>

          <p className="auth-lead">
            A unified workspace for crew documentation, immigration verification and vessel clearance.
          </p>

          <div className="auth-steps" role="list">
            <div className="auth-step-row" role="listitem">
              <div className="auth-step-label">
                <span className="auth-step-num">01</span>
                <span>— Document</span>
              </div>
              <div className="auth-step-text">Crew documentation management.</div>
            </div>

            <div className="auth-step-row" role="listitem">
              <div className="auth-step-label">
                <span className="auth-step-num">02</span>
                <span>— Verify</span>
              </div>
              <div className="auth-step-text">Information review and validation.</div>
            </div>

            <div className="auth-step-row" role="listitem">
              <div className="auth-step-label">
                <span className="auth-step-num">03</span>
                <span>— Clear</span>
              </div>
              <div className="auth-step-text">Immigration clearance preparation.</div>
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
}
