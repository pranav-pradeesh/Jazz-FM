import { CheckCircle2, Clock, Radio } from 'lucide-react';
import { RequestStatus } from '../shared/queueLogic';

interface StatusTagProps {
  status: RequestStatus;
}

export function StatusTag({ status }: StatusTagProps) {
  if (status === 'playing') {
    return (
      <span
        data-status="playing"
        className="inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-medium tracking-tight border border-[#F5DF00]/40 bg-[#F5DF00]/12 text-[#F5DF00] rounded whitespace-nowrap shrink-0"
      >
        <Radio className="w-3.5 h-3.5" aria-hidden="true" />
        <span>Currently Playing</span>
      </span>
    );
  }

  if (status === 'approved') {
    return (
      <span
        data-status="approved"
        className="inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-medium tracking-tight border border-emerald-500/35 bg-emerald-500/10 text-emerald-300 rounded whitespace-nowrap shrink-0"
      >
        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
        <span>Approved</span>
      </span>
    );
  }

  return (
    <span
      data-status="pending"
      className="inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-medium tracking-tight border border-amber-400/35 bg-amber-400/10 text-amber-300 rounded whitespace-nowrap shrink-0"
    >
      <Clock className="w-3.5 h-3.5" aria-hidden="true" />
      <span>Pending</span>
    </span>
  );
}
