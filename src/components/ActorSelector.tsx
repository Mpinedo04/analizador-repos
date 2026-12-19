import { Bot, Layers, Users } from 'lucide-react';
import { tr } from '../i18n';

export function ActorSelector<T extends string>({ options, value, onChange }: {
  options: [T, string][];
  value: T;
  onChange: (group: T) => void;
}) {
  return (
    <div role="group" aria-label={tr('Filtrar actividad')} className="inline-flex max-w-full flex-wrap gap-1 rounded-xl border border-zinc-800 bg-zinc-950 p-1">
      {options.map(([id, label]) => {
        const Icon = id === 'target' || id === 'bot' ? Bot : id === 'human' || id === 'community' ? Users : Layers;
        return (
          <button key={id} type="button" onClick={() => onChange(id)} aria-pressed={value === id}
            className={`inline-flex min-w-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
              value === id ? 'bg-indigo-500/20 text-indigo-200 ring-1 ring-inset ring-indigo-400/25' : 'text-zinc-400 hover:bg-zinc-900 hover:text-white'
            }`}>
            <Icon className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function ActivityStatus({ error, retry }: { error?: string | null; retry: () => void }) {
  return <div role="status" className="my-3 text-xs text-zinc-300">
    {error ? <>{error} <button type="button" className="text-indigo-300 underline" onClick={retry}>{tr('Reintentar')}</button></>
      : tr('Identificando autores y responsables de cierres…')}
  </div>;
}
