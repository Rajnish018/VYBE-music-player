import { useMemo, useState } from 'react';
import AuthLayout from './AuthLayout';

function getPasswordStrength(password = '') {
  const value = String(password || '');
  if (!value) return { level: 0, label: '' };

  let score = 0;
  if (value.length >= 6) score += 1;
  if (value.length >= 10) score += 1;
  if (/[A-Z]/.test(value) && /[a-z]/.test(value)) score += 1;
  if (/\d/.test(value) || /[^A-Za-z0-9]/.test(value)) score += 1;

  const labels = ['', 'Too short', 'Fair', 'Good', 'Strong'];
  return {
    level: Math.max(1, Math.min(4, score)),
    label: labels[Math.max(1, Math.min(4, score))],
  };
}

function SignupPage({
  form,
  loading,
  error,
  onChange,
  onSubmit,
  onSwitch,
}) {
  const [showPassword, setShowPassword] = useState(false);

  const strength = useMemo(
    () => getPasswordStrength(form.password),
    [form.password],
  );

  return (
    <AuthLayout>
      <div className="auth-card-header">
        <p className="eyebrow">Get started</p>
        <h1>Create your library</h1>
        <p className="auth-copy">
          Set up your Aura account to sync favorites, playlists, and playback across devices.
        </p>
      </div>

      <form className="auth-form-modern" onSubmit={onSubmit}>
        <div className="auth-field">
          <label htmlFor="signup-email">Email address</label>
          <div className="auth-input-wrap">
            <input
              id="signup-email"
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
          <label htmlFor="signup-password">Password</label>
          <div className="auth-input-wrap has-action">
            <input
              id="signup-password"
              type={showPassword ? 'text' : 'password'}
              required
              minLength="6"
              autoComplete="new-password"
              placeholder="At least 6 characters"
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

          {strength.level > 0 ? (
            <div className="auth-strength" data-level={strength.level} aria-live="polite">
              <div className="auth-strength-bar" aria-hidden="true">
                <span />
                <span />
                <span />
                <span />
              </div>
              <div className="auth-strength-label">
                <span>Password strength</span>
                <strong>{strength.label}</strong>
              </div>
            </div>
          ) : null}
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
              Creating account…
            </>
          ) : (
            'Create account'
          )}
        </button>
      </form>

      <div className="auth-footer-switch">
        <span>Already have an account?</span>
        <button type="button" onClick={onSwitch}>
          Sign in
        </button>
      </div>
    </AuthLayout>
  );
}

export default SignupPage;
