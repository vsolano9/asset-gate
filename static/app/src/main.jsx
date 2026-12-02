import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { view } from '@forge/bridge';
import Panel from './Panel.jsx';
import Settings from './Settings.jsx';
import './styles.css';

/** One bundle serves both modules; the module key decides which view renders. */
function App() {
  const [moduleKey, setModuleKey] = useState(null);
  useEffect(() => {
    view.theme?.enable?.().catch(() => {});
    view.getContext().then((ctx) => setModuleKey(ctx.moduleKey));
  }, []);
  if (!moduleKey) return null;
  return moduleKey === 'asset-gate-settings' ? <Settings /> : <Panel />;
}

createRoot(document.getElementById('root')).render(<App />);
