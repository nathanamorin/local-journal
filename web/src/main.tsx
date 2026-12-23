import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './styles/app.css'
import { registerServiceWorker } from './lib/pwa'
import { applyTheme, getThemePref } from './lib/theme'

applyTheme(getThemePref())
registerServiceWorker()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
