interface HeaderBarProps {
  onFocusRequestForm: () => void;
  isAdmin?: boolean;
}

export function HeaderBar({ onFocusRequestForm, isAdmin = false }: HeaderBarProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#0A0A0C]/95 backdrop-blur-md">
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-4 sm:gap-8">
        <a
          href="#live-deck"
          className="font-display text-lg sm:text-xl font-bold tracking-tight text-[#F5DF00] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
        >
          Jazz FM
        </a>

        <nav aria-label="Primary sections" className="hidden md:flex items-center gap-7 text-sm font-medium text-zinc-400">
          <a
            href="#live-deck"
            className="hover:text-white transition-colors whitespace-nowrap shrink-0 py-1"
          >
            Now Playing
          </a>
          {isAdmin && (
            <a
              href="#vote-queue"
              className="hover:text-white transition-colors whitespace-nowrap shrink-0 py-1"
            >
              Up Next
            </a>
          )}
          <a
            href="#request-dashboard"
            className="hover:text-white transition-colors whitespace-nowrap shrink-0 py-1"
          >
            Request Track
          </a>
        </nav>

        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={onFocusRequestForm}
            className="px-3.5 sm:px-4 py-2 min-h-[38px] sm:min-h-[40px] rounded-lg bg-[#F5DF00] text-[#0A0A0C] text-xs sm:text-sm font-semibold hover:bg-[#ffe81a] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            Request Track
          </button>
        </div>
      </div>

      <nav
        aria-label="Mobile sections"
        className="md:hidden border-t border-white/[0.06] px-4 py-2 flex items-center justify-around gap-3 text-xs font-medium text-zinc-400"
      >
        <a href="#live-deck" className="hover:text-white whitespace-nowrap shrink-0 py-1">
          Now Playing
        </a>
        {isAdmin && (
          <a href="#vote-queue" className="hover:text-white whitespace-nowrap shrink-0 py-1">
            Up Next
          </a>
        )}
        <a href="#request-dashboard" className="hover:text-white whitespace-nowrap shrink-0 py-1">
          Request Track
        </a>
      </nav>
    </header>
  );
}
