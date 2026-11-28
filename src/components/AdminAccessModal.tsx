import { FormEvent, useEffect, useRef, useState } from 'react';
import { Lock, X } from 'lucide-react';
import { AdminAuthResponse, AdminStatus } from '../hooks/useStationSocket';

interface AdminAccessModalProps {
  open: boolean;
  adminStatus: AdminStatus;
  onClose: () => void;
  onSetupPasscode: (passcode: string) => Promise<AdminAuthResponse>;
  onLogin: (passcode: string) => Promise<AdminAuthResponse>;
}

export function AdminAccessModal({
  open,
  adminStatus,
  onClose,
  onSetupPasscode,
  onLogin,
}: AdminAccessModalProps) {
  const [passcode, setPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setPasscode('');
      setConfirmPasscode('');
      setError(null);
      window.setTimeout(() => inputRef.current?.focus(), 30);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const isSetup = adminStatus.setupRequired;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmed = passcode.trim();
    if (!trimmed) {
      setError('Enter an admin passcode.');
      return;
    }

    if (isSetup) {
      if (trimmed.length < 6) {
        setError('Passcode must be at least 6 characters.');
        return;
      }
      if (trimmed !== confirmPasscode.trim()) {
        setError('Passcodes do not match.');
        return;
      }
    }

    setSubmitting(true);
    const res = isSetup
      ? await onSetupPasscode(trimmed)
      : await onLogin(trimmed);
    setSubmitting(false);

    if (!res.ok) {
      setError(res.error || 'Authentication failed.');
      return;
    }

    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
    >
      <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-xl border border-white/[0.12] bg-[#121216] p-5 sm:p-6 space-y-5 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg border border-[#F5DF00]/35 bg-[#F5DF00]/10 text-[#F5DF00] flex items-center justify-center shrink-0">
              <Lock className="w-4 h-4" aria-hidden="true" />
            </div>
            <div>
              <h2 id="admin-modal-title" className="font-display text-lg font-bold text-white">
                {isSetup ? 'Set Jazz FM Admin Passcode' : 'Jazz FM Admin Sign In'}
              </h2>
              <p className="text-xs text-zinc-400">
                {isSetup
                  ? 'First-time setup to protect playback links and queue controls.'
                  : 'Sign in to reveal YouTube Music links and manage the queue.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close admin sign in"
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="admin-passcode-input" className="block text-xs font-medium text-zinc-300 mb-1.5">
              {isSetup ? 'Create Admin Passcode' : 'Admin Passcode'}
            </label>
            <input
              ref={inputRef}
              id="admin-passcode-input"
              type="password"
              autoComplete={isSetup ? 'new-password' : 'current-password'}
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder={isSetup ? 'Minimum 6 characters' : 'Enter admin passcode'}
              className="w-full px-3.5 py-2.5 min-h-[42px] rounded-lg border border-white/12 bg-[#0A0A0C] text-base sm:text-sm text-white placeholder:text-zinc-500 focus:border-[#F5DF00] focus:outline-none"
            />
          </div>

          {isSetup && (
            <div>
              <label htmlFor="admin-passcode-confirm" className="block text-xs font-medium text-zinc-300 mb-1.5">
                Confirm Admin Passcode
              </label>
              <input
                id="admin-passcode-confirm"
                type="password"
                autoComplete="new-password"
                value={confirmPasscode}
                onChange={(e) => setConfirmPasscode(e.target.value)}
                placeholder="Re-enter passcode"
                className="w-full px-3.5 py-2.5 min-h-[42px] rounded-lg border border-white/12 bg-[#0A0A0C] text-base sm:text-sm text-white placeholder:text-zinc-500 focus:border-[#F5DF00] focus:outline-none"
              />
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300"
            >
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 min-h-[40px] rounded-lg border border-white/12 text-xs font-medium text-zinc-300 hover:bg-white/[0.06] transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 min-h-[40px] rounded-lg bg-[#F5DF00] text-[#0A0A0C] text-xs font-semibold hover:bg-[#ffe81a] disabled:opacity-50 transition-colors cursor-pointer"
            >
              {submitting
                ? 'Verifying...'
                : isSetup
                ? 'Save & Unlock Links'
                : 'Unlock Admin View'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
