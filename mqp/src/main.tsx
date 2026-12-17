import React from 'react'; import { createRoot } from 'react-dom/client'; import './index.css';
import Guest from './Guest'; import InstallGate from './InstallGate'; import Host from './Host';
try { document.documentElement.dataset.theme = localStorage.getItem('mqp_theme') === 'light' ? 'light' : 'dark'; } catch { document.documentElement.dataset.theme = 'dark'; }
createRoot(document.getElementById('root')!).render(location.pathname.startsWith('/host') ? <Host/> : <InstallGate><Guest/></InstallGate>);
