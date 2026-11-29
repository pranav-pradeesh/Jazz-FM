import { useCallback, useEffect, useRef, useState } from 'react';
import { AdminAccessModal } from './components/AdminAccessModal';
import { AdminStudioPanel } from './components/AdminStudioPanel';
import { HeaderBar } from './components/HeaderBar';
import { LiveQueueList } from './components/LiveQueueList';
import { NowPlayingDeck } from './components/NowPlayingDeck';
import { LiveStreamPlayer } from './components/LiveStreamPlayer';
import { RequestFormPanel } from './components/RequestFormPanel';
import { LoadingScreen } from './components/LoadingScreen';
import { AdminRequestToast } from './components/AdminRequestToast';
import { AdminPlaylistPanel } from './components/AdminPlaylistPanel';
import { useStationSocket } from './hooks/useStationSocket';
import { useLenis } from './hooks/useLenis';

export default function App() {
  const {
    clientId,
    station,
    loading,
    connectionState,
    actionError,
    clearActionError,
    adminNotifications,
    dismissAdminNotification,
    clearAdminNotifications,
    adminStatus,
    adminToken,
    addPlaylistTrack,
    setupAdminPasscode,
    loginAdmin,
    logoutAdmin,
    submitRequest,
    castVote,
    djApprove,
    djAdvance,
    djRemove,
    djStopPlaying,
    djClearQueue,
    djToggleRequests,
    djToggleVoting,
  } = useStationSocket('jazz-fm');

  const [adminModalOpen, setAdminModalOpen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [splashDone, setSplashDone] = useState(false);
  const handleSplashDone = useCallback(() => setSplashDone(true), []);
  const titleInputRef = useRef<HTMLInputElement | null>(null);

  // Smooth scrolling (Lenis) + GSAP ticker integration.
  useLenis();

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (window.location.pathname === '/admin' || params.get('admin') === '1') {
      setAdminModalOpen(true);
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setAdminModalOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const handleCloseAdminModal = () => {
    setAdminModalOpen(false);
    if (
      window.location.pathname === '/admin' ||
      new URLSearchParams(window.location.search).has('admin')
    ) {
      window.history.replaceState(null, '', '/');
    }
  };

  const handleFocusRequestForm = () => {
    const el = titleInputRef.current;
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      window.setTimeout(() => el.focus(), 250);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#0A0A0C] text-[#F4F4F6]">
      {!splashDone && <LoadingScreen onDone={handleSplashDone} />}
      <HeaderBar isAdmin={adminStatus.isAdmin} onFocusRequestForm={handleFocusRequestForm} />

      <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 py-6 sm:py-8">
        {actionError && (
          <div
            role="alert"
            className="mb-6 rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-3 flex items-center justify-between gap-4 text-sm text-red-200"
          >
            <span>{actionError}</span>
            <button
              type="button"
              onClick={clearActionError}
              className="text-xs font-medium text-red-200 underline hover:text-white cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        <div className="w-full space-y-6">
          {/* Live FM stream — repeating animation when on air; no "what's next" */}
          <LiveStreamPlayer
            stationName={station?.name ?? 'Jazz FM'}
            accentHex={station?.accentHex ?? '#F5DF00'}
          />

          {loading ? (
            <div
              aria-busy="true"
              aria-label="Loading Jazz FM studio"
              className="space-y-6"
            >
              <div className="h-64 rounded-xl border border-white/[0.08] bg-[#121216] animate-pulse" />
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
                <div className="xl:col-span-7 h-96 rounded-xl border border-white/[0.08] bg-[#121216] animate-pulse" />
                <div className="xl:col-span-5 h-96 rounded-xl border border-white/[0.08] bg-[#121216] animate-pulse" />
              </div>
            </div>
          ) : !station ? (
            <div
              role="alert"
              className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-6 text-sm text-red-200"
            >
              <p className="font-semibold text-white">Can't reach the Jazz FM backend.</p>
              <p className="mt-1 text-red-200/80">
                {actionError ?? 'No station data.'} Make sure the server is running
                (<code>/api/stations</code> + <code>/ws</code>), then refresh.
              </p>
            </div>
          ) : (
            <>
              {adminStatus.isAdmin && (
                <AdminStudioPanel
                  station={station}
                  clientId={clientId}
                  nowMs={nowMs}
                  onLogoutAdmin={() => void logoutAdmin()}
                  onToggleVoting={() => void djToggleVoting()}
                  onToggleRequests={() => void djToggleRequests()}
                  onAdvanceQueue={(trackId) => void djAdvance(trackId)}
                  onStopPlaying={() => void djStopPlaying()}
                  onClearQueue={() => void djClearQueue()}
                  onApprove={(trackId, status) => void djApprove(trackId, status)}
                  onRemove={(trackId) => void djRemove(trackId)}
                  onSubmitRequest={submitRequest}
                />
              )}

              {adminStatus.isAdmin && (
                <AdminPlaylistPanel
                  stationId={station.id}
                  adminToken={adminToken}
                  onAddPlaylistTrack={addPlaylistTrack}
                />
              )}

              {adminStatus.isAdmin ? (
                <>
                  {/* Admin: internal request queue management (not shown to listeners) */}
                  <NowPlayingDeck
                    station={station}
                    nowMs={nowMs}
                    connectionState={connectionState}
                    isAdmin={adminStatus.isAdmin}
                    onAdvanceQueue={() => void djAdvance()}
                    onToggleRequests={() => void djToggleRequests()}
                  />

                  <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
                    <div className="xl:col-span-7 min-w-0">
                      <LiveQueueList
                        station={station}
                        clientId={clientId}
                        nowMs={nowMs}
                        isAdmin={adminStatus.isAdmin}
                        onLogoutAdmin={() => void logoutAdmin()}
                        onToggleVoting={() => void djToggleVoting()}
                        onVote={(trackId, direction) => void castVote(trackId, direction)}
                        onDjApprove={(trackId, status) => void djApprove(trackId, status)}
                        onDjPlayNow={(trackId) => void djAdvance(trackId)}
                        onDjRemove={(trackId) => void djRemove(trackId)}
                        onFocusRequestForm={handleFocusRequestForm}
                      />
                    </div>

                    <div className="xl:col-span-5 min-w-0">
                      <RequestFormPanel
                        station={station}
                        clientId={clientId}
                        nowMs={nowMs}
                        isAdmin={adminStatus.isAdmin}
                        titleInputRef={titleInputRef}
                        onSubmitRequest={submitRequest}
                      />
                    </div>
                  </div>
                </>
              ) : (
                /* Listeners: live stream + request form only — no "what's next" */
                <RequestFormPanel
                  station={station}
                  clientId={clientId}
                  nowMs={nowMs}
                  isAdmin={adminStatus.isAdmin}
                  titleInputRef={titleInputRef}
                  onSubmitRequest={submitRequest}
                />
              )}
            </>
          )}
        </div>
      </main>

      <footer className="border-t border-white/[0.08] py-6 mt-8">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 flex flex-wrap items-center justify-between gap-4 text-xs text-zinc-500">
          <span>Jazz FM</span>
          <a href="#live-deck" className="hover:text-zinc-300 transition-colors">
            Back to top
          </a>
        </div>
      </footer>

      <AdminAccessModal
        open={adminModalOpen}
        adminStatus={adminStatus}
        onClose={handleCloseAdminModal}
        onSetupPasscode={setupAdminPasscode}
        onLogin={loginAdmin}
      />

      {adminStatus.isAdmin && (
        <AdminRequestToast
          notifications={adminNotifications}
          onDismiss={dismissAdminNotification}
          onClear={clearAdminNotifications}
        />
      )}
    </div>
  );
}
