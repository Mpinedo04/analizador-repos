import { tr } from '../i18n';
import type { AppMode } from '../types/github';
import { PulseArt } from './PulseArt';
import { ChevronUp, CirclePlay, SlidersHorizontal } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

const intros = {
  radiography: [
    'Radiografía de repositorio',
    'Explora la salud de un proyecto, su ritmo de cierre y los cuellos de botella.',
  ],
  profile: [
    'Usuario u organización',
    'Descubre qué proyectos reciben más atención y cuáles se están quedando atrás.',
  ],
  comparator: [
    'Comparador de repositorios',
    'Contrasta la salud, el volumen de trabajo y la evolución de varios proyectos.',
  ],
  bot: [
    'Monitor de bots',
    'Sigue la actividad de un bot y comprueba cómo evoluciona la cola del equipo.',
  ],
  atlas: [
    'Tamaño de repositorios',
    'Explora varios repositorios como bolas flotantes en 2D y 3D según sus líneas exactas de código, carpetas y lenguajes.',
  ],
} as const;

interface QueryPanelProps {
  mode: AppMode;
  demoLabel: string;
  onDemo: () => void;
  actions?: ReactNode;
  result: string | null;
  title: string;
  editLabel: string;
  editRequest?: number;
  children: ReactNode;
}

export function QueryPanel({
  result,
  title,
  editLabel,
  editRequest,
  mode,
  onDemo,
  demoLabel,
  actions,
  children,
}: QueryPanelProps) {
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
  const shortcuts = (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
      <button type="button" onClick={onDemo} className="rp-demo-link">
        <CirclePlay size={17} />
        {demoLabel}
      </button>
      {actions}
    </div>
  );
  if (!result) {
    const [label, subtitle] = intros[mode];
    return (
      <div className="rp-landing">
        <div className="rp-intro">
          <PulseArt mode={mode} />
          <div className="relative">
            <h1>{tr(label)}</h1>
            <p>{tr(subtitle)}</p>
            {shortcuts}
          </div>
        </div>
        {children}
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <div className="rp-toolbar">
        <h1 ref={heading} className="rp-page-title">
          {title}
        </h1>
        <button
          type="button"
          className="rp-control"
          aria-expanded={editing}
          onClick={() => setEditing(!editing)}
        >
          {editing ? <ChevronUp size={15} /> : <SlidersHorizontal size={15} />}
          {editing ? tr('Ocultar controles') : editLabel}
        </button>
      </div>
      {editing && (
        <div className="space-y-3">
          {shortcuts}
          {children}
        </div>
      )}
    </div>
  );
}
