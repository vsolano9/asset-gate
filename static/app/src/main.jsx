import React, { Suspense, lazy, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { view } from '@forge/bridge';
import BackgroundStatus from './BackgroundStatus.jsx';
import './styles.css';

// The panel (with three.js) and the settings page load on demand, so the invisible
// background status watcher stays small.
const Panel = lazy(() => import('./Panel.jsx'));
const Settings = lazy(() => import('./Settings.jsx'));

/** One bundle serves every module; the module key decides which view renders. */
const VIEWS = { 'asset-gate-settings': Settings, 'asset-gate-status-watcher': BackgroundStatus };

function App() {
  const [moduleKey, setModuleKey] = useState(null);
  useEffect(() => {
    view.theme?.enable?.().catch(() => {});
    view.getContext().then((ctx) => setModuleKey(ctx.moduleKey));
  }, []);
  if (!moduleKey) return null;
  const View = VIEWS[moduleKey] ?? Panel;
  return (
    <Suspense fallback={null}>
      <View />
    </Suspense>
  );
}

createRoot(document.getElementById('root')).render(<App />);
