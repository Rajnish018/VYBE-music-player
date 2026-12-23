import { useState } from 'react';
import AuthLayout from './AuthLayout';

function LoginPage({
  form,
  loading,
  error,
  onChange,
  onSubmit,
  onSwitch,
}) {
  const [showPassword, setShowPassword] = useState(false);

  return (
    <AuthLayout>
      <div className="auth-card-header">
        <p className="eyebrow">Welcome back</p>
        <h1>Sign in to Aura</h1>
        <p className="auth-copy">
          Stream your albums, favorites, and playlists from wherever you left off.
        </p>
      </div>

      <form className="auth-form-modern" onSubmit={onSubmit}>
        <div className="auth-field">
          <label htmlFor="login-email">Email address</label>
          <div className="auth-input-wrap">
            <input
              id="login-email"
              type="email"
              required
              autoComplete="email"
              placeholder="you@example.com"
              value={form.email}
              onChange={(event) =>
                onChange({
                  ...form,
                  email: event.target.value,
                })
              }
            />
          </div>
        </div>

        <div className="auth-field">
          <label htmlFor="login-password">Password</label>
          <div className="auth-input-wrap has-action">
            <input
              id="login-password"
              type={showPassword ? 'text' : 'password'}
              required
              minLength="6"
              autoComplete="current-password"
              placeholder="Enter your password"
              value={form.password}
              onChange={(event) =>
                onChange({
                  ...form,
                  password: event.target.value,
                })
              }
            />
            <button
              type="button"
              className="auth-eye-btn"
              onClick={() => setShowPassword((current) => !current)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              aria-pressed={showPassword}
            >
              {showPassword ? 'Hide' : 'Show'}
            </button>
          </div>
        </div>

        {error ? (
          <div className="auth-alert" role="alert">
            {error}
          </div>
        ) : null}

        <button className="auth-submit-btn" type="submit" disabled={loading}>
          {loading ? (
            <>
              <span className="auth-btn-spinner" aria-hidden="true" />
              Signing in…
            </>
          ) : (
            'Sign in'
          )}
        </button>
      </form>

      <div className="auth-footer-switch">
        <span>New to Aura?</span>
        <button type="button" onClick={onSwitch}>
          Create an account
        </button>
      </div>
    </AuthLayout>
  );
}

export default LoginPage;
