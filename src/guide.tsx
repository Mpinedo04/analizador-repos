import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { FullGuide } from './components/FullGuide';
import './index.css';
import './guide.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <FullGuide />
  </StrictMode>
);
