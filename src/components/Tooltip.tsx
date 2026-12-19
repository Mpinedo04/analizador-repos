import { tr } from '../i18n';
import { HelpCircle } from 'lucide-react';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { usePanelVisible } from './ModePanel';

interface TooltipProps {
  text: string;
  align?: 'left' | 'center' | 'right';
}

export function InfoTooltip({ text, align = 'center' }: TooltipProps) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const tip = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const visible = usePanelVisible();

  useLayoutEffect(() => {
    if (!open) return;
    if (!visible || !button.current || !tip.current) {
      setOpen(false);
      return;
    }
    const rect = button.current.getBoundingClientRect();
    const box = tip.current;
    const left =
      align === 'left'
        ? rect.left
        : align === 'right'
          ? rect.right - box.offsetWidth
          : rect.left + (rect.width - box.offsetWidth) / 2;
    box.style.left = Math.max(8, Math.min(left, window.innerWidth - box.offsetWidth - 8)) + 'px';
    box.style.top =
      (rect.top >= box.offsetHeight + 10 ? rect.top - box.offsetHeight - 8 : rect.bottom + 8) +
      'px';

    const close = () => setOpen(false);
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        close();
      }
    };
    const outside = (event: PointerEvent) => {
      if (!button.current?.contains(event.target as Node)) close();
    };
    document.addEventListener('keydown', escape, true);
    document.addEventListener('pointerdown', outside);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('keydown', escape, true);
      document.removeEventListener('pointerdown', outside);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [open, visible, align, text]);

  return (
    <>
      <button
        ref={button}
        type="button"
        onPointerEnter={(event) => {
          if (event.pointerType === 'mouse') setOpen(true);
        }}
        onPointerLeave={(event) => {
          if (event.pointerType === 'mouse') setOpen(false);
        }}
        onFocus={(event) => {
          if (event.target.matches(':focus-visible')) setOpen(true);
        }}
        onClick={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        aria-label={tr('Más información')}
        aria-describedby={open ? id : undefined}
        className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-zinc-400 hover:text-zinc-200 focus:text-indigo-300"
      >
        <HelpCircle size={15} />
      </button>
      {open &&
        visible &&
        createPortal(
          <span
            ref={tip}
            id={id}
            role="tooltip"
            className="pointer-events-none fixed z-[70] w-72 max-w-[calc(100vw-16px)] rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs leading-relaxed text-zinc-200 shadow-xl"
          >
            {text}
          </span>,
          document.body
        )}
    </>
  );
}
