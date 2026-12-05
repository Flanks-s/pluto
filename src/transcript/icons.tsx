// Small line icons for the transcript (16 px grid, stroke follows currentColor).
const base = { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5,
  strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };

export const CopyIcon = () => (
  <svg {...base}><rect x="5.25" y="5.25" width="8" height="8" rx="1.75" /><path d="M10.75 5.25V4a1.25 1.25 0 0 0-1.25-1.25H4A1.25 1.25 0 0 0 2.75 4v5.5A1.25 1.25 0 0 0 4 10.75h1.25" /></svg>
);
export const CheckIcon = () => (<svg {...base}><path d="M3.5 8.5l3 3 6-7" /></svg>);
export const Chevron = ({ open }: { open?: boolean }) => (
  <svg {...base} width={10} height={10} className={`oc-chev${open ? ' open' : ''}`}><path d="M6 3.5L10.5 8 6 12.5" /></svg>
);
/** Clockwise spinner (M19: the macOS one turned the wrong way). */
export const Spinner = () => (
  <svg {...base} className="oc-spin" width={12} height={12}><circle cx="8" cy="8" r="6" opacity=".25" /><path d="M8 2a6 6 0 0 1 6 6" /></svg>
);
export const HandIcon = () => (
  <svg {...base}><path d="M5.5 8V3.75a1 1 0 0 1 2 0V7.5M7.5 7V2.75a1 1 0 0 1 2 0V7.5M9.5 7.25V3.75a1 1 0 0 1 2 0v5.5c0 2.6-1.6 4.5-4 4.5-1.6 0-2.6-.8-3.4-2.1L2.6 9.3a1 1 0 0 1 1.6-1.2L5.5 9.5" /></svg>
);
export const QuestionIcon = () => (
  <svg {...base}><circle cx="8" cy="8" r="6.25" /><path d="M6.3 6.2a1.8 1.8 0 0 1 3.5.5c0 1.2-1.8 1.5-1.8 2.6M8 11.4v.1" /></svg>
);
export const ErrorIcon = () => (
  <svg {...base}><circle cx="8" cy="8" r="6.25" /><path d="M8 4.75v3.75M8 11.1v.1" /></svg>
);
export const StopIcon = () => (
  <svg {...base}><circle cx="8" cy="8" r="6.25" /><path d="M5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4" /></svg>
);
export const TerminalIcon = () => (
  <svg {...base} width={12} height={12}><path d="M3 4.5l3 3-3 3M7.5 11.5h5" /></svg>
);
export const ArrowDown = () => (<svg {...base} width={12} height={12}><path d="M8 3v10M4 9l4 4 4-4" /></svg>);
export const CompactIcon = () => (<svg {...base} width={12} height={12}><path d="M3 5h10M5 8h6M6.5 11h3" /></svg>);
