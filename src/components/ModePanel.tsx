import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

const Visible = createContext(true);
export function usePanelVisible() {
  return useContext(Visible);
}

// Keep visited controls and graph dimensions alive, without leaving hidden
// panels in the focus order or running animation frames in the background.
export function ModePanel({ active, children }: { active: boolean; children: ReactNode }) {
  const parentVisible = usePanelVisible();
  const [visited, setVisited] = useState(active);
  useEffect(() => {
    if (active) setVisited(true);
  }, [active]);
  if (!visited && !active) return null;
  return (
    <Visible.Provider value={active && parentVisible}>
      <div
        ref={(node) => {
          if (node) node.inert = !active;
        }}
        className={active ? undefined : 'invisible relative h-0 overflow-hidden [contain:strict]'}
        aria-hidden={!active || undefined}
      >
        {children}
      </div>
    </Visible.Provider>
  );
}
