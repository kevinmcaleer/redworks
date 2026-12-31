import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// Order is the cascade: Bootstrap first, then the tokens, then the theme that
// answers Bootstrap's variables with them. See design/design-system.md.
import 'bootstrap/dist/css/bootstrap.min.css'
import './styles/fonts.css'
import './styles/tokens.css'
import './styles/theme.css'
import './index.css'
import App from './App.tsx'
import { listenForInstall } from './pwa/install'
import { registerServiceWorker } from './pwa/updates'

listenForInstall()
// Not in development, where a cached page would hide the edit just made.
if (import.meta.env.PROD) void registerServiceWorker()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
