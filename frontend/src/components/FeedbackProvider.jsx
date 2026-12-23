import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import './FeedbackProvider.css';

const FeedbackContext = createContext(null);

let nextToastId = 1;

export function FeedbackProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const [dialog, setDialog] = useState(null);
  const resolverRef = useRef(null);
  const timersRef = useRef(new Map());

  const dismissToast = useCallback((id) => {
    const timer = timersRef.current.get(id);
    if (timer) {
      window.clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts((current) => current.filter((item) => item.id !== id));
  }, []);

  const showToast = useCallback(
    (message, options = {}) => {
      const text = String(message || '').trim();
      if (!text) return null;

      const type = typeof options === 'string'
        ? options
        : options.type || 'info';
      const duration = typeof options === 'object' && Number.isFinite(options.duration)
        ? options.duration
        : type === 'error'
          ? 5000
          : 3200;

      const id = nextToastId++;
      setToasts((current) => [
        ...current.slice(-3),
        { id, text, type },
      ]);

      if (duration > 0) {
        const timer = window.setTimeout(() => {
          dismissToast(id);
        }, duration);
        timersRef.current.set(id, timer);
      }

      return id;
    },
    [dismissToast],
  );

  const closeDialog = useCallback((result) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setDialog(null);
    if (resolve) resolve(Boolean(result));
  }, []);

  const confirm = useCallback((options = {}) => {
    if (resolverRef.current) {
      resolverRef.current(false);
    }

    const config = typeof options === 'string'
      ? { message: options }
      : options;

    return new Promise((resolve) => {
      resolverRef.current = resolve;
      setDialog({
        title: config.title || 'Please confirm',
        message: config.message || 'Are you sure you want to continue?',
        confirmLabel: config.confirmLabel || 'Confirm',
        cancelLabel: config.cancelLabel || 'Cancel',
        danger: Boolean(config.danger),
      });
    });
  }, []);

  useEffect(() => {
    if (!dialog) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        closeDialog(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [dialog, closeDialog]);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers.values()) {
        window.clearTimeout(timer);
      }
      timers.clear();
      if (resolverRef.current) {
        resolverRef.current(false);
        resolverRef.current = null;
      }
    };
  }, []);

  const value = useMemo(
    () => ({ showToast, dismissToast, confirm }),
    [showToast, dismissToast, confirm],
  );

  return (
    <FeedbackContext.Provider value={value}>
      {children}

      {toasts.length > 0 ? (
        <div className="aura-toast-stack" role="region" aria-label="Notifications">
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className={`aura-toast aura-toast-${toast.type}`}
              role={toast.type === 'error' ? 'alert' : 'status'}
            >
              <span>{toast.text}</span>
              <button
                type="button"
                className="aura-toast-close"
                aria-label="Dismiss notification"
                onClick={() => dismissToast(toast.id)}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      ) : null}

      {dialog ? (
        <div
          className="aura-confirm-backdrop"
          role="presentation"
          onClick={() => closeDialog(false)}
        >
          <div
            className="aura-confirm-dialog"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="aura-confirm-title"
            aria-describedby="aura-confirm-message"
            onClick={(event) => event.stopPropagation()}
          >
            <h2 id="aura-confirm-title">{dialog.title}</h2>
            <p id="aura-confirm-message">{dialog.message}</p>
            <div className="aura-confirm-actions">
              <button
                type="button"
                className="aura-confirm-btn aura-confirm-cancel"
                onClick={() => closeDialog(false)}
              >
                {dialog.cancelLabel}
              </button>
              <button
                type="button"
                className={`aura-confirm-btn ${
                  dialog.danger ? 'aura-confirm-danger' : 'aura-confirm-primary'
                }`}
                onClick={() => closeDialog(true)}
                autoFocus
              >
                {dialog.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </FeedbackContext.Provider>
  );
}

const fallbackFeedback = {
  showToast: () => null,
  dismissToast: () => {},
  confirm: () => Promise.resolve(false),
};

export function useFeedback() {
  return useContext(FeedbackContext) || fallbackFeedback;
}
