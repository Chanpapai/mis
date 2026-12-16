import React from 'react'; import { createRoot } from 'react-dom/client'; import './index.css';
import Guest from './Guest'; import Host from './Host';
createRoot(document.getElementById('root')!).render(location.pathname.startsWith('/host') ? <Host/> : <Guest/>);
