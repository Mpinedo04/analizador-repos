import { ChevronUp, SlidersHorizontal } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

interface QueryPanelProps {
  result: string | null;
  title: string;
  editLabel: string;
  editRequest?: number;
  children: ReactNode;
}

export function QueryPanel({ result, title, editLabel, editRequest, children }: QueryPanelProps) {
  const [editing, setEditing] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const previous = useRef(result);
  useLayoutEffect(() => {
    const replacingForm = !previous.current || editing;
    previous.current = result;
    setEditing(false);
    const target = heading.current;
    if (
      replacingForm &&
      target &&
      !target.closest('[inert]') &&
      target.getBoundingClientRect().top < 0
    ) {
      window.scrollTo(0, 0);
    }
  }, [result]);
  useEffect(() => {
    if (editRequest) setEditing(true);
  }, [editRequest]);
  if (!result) return <>{children}</>;
  return (
    <div className="space-y-3">
      <div className="rp-toolbar">
        <h1 ref={heading} className="text-xl font-semibold tracking-tight">
          {title}
        </h1>
        <button
          type="button"
          className="rp-control"
          aria-expanded={editing}
          onClick={() => setEditing(!editing)}
        >
          {editing ? <ChevronUp size={15} /> : <SlidersHorizontal size={15} />}
          {editing ? 'Ocultar controles' : editLabel}
        </button>
      </div>
      {editing && children}
    </div>
  );
}
