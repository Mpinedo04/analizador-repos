import { HelpCircle } from 'lucide-react';
import { useState } from 'react';

interface TooltipProps {
  text: string;
  align?: 'left' | 'center' | 'right';
}

export function InfoTooltip({ text, align = 'center' }: TooltipProps) {
  const [open, setOpen] = useState(false);

  const alignClasses =
    align === 'left'
      ? 'left-0'
      : align === 'right'
        ? 'right-0'
        : 'left-1/2 -translate-x-1/2';

  return (
    <span
      className="relative inline-flex items-center"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        aria-label={text}
        className="inline-flex h-4 w-4 items-center justify-center rounded-full text-zinc-500 transition-colors hover:text-zinc-200 focus:outline-none focus:text-indigo-400"
      >
        <HelpCircle className="h-3.5 w-3.5" />
      </button>
      {open && (
        <span
          role="tooltip"
          className={`pointer-events-none absolute bottom-full z-50 mb-2 w-64 rounded-lg border border-zinc-700/80 bg-zinc-900/95 px-3 py-2 text-xs font-normal leading-relaxed text-zinc-200 shadow-xl backdrop-blur-md ${alignClasses}`}
        >
          {text}
        </span>
      )}
    </span>
  );
}
