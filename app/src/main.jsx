import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import './styles.css'
import './theme-light.css'
import { applyTheme } from './lib/theme.js'
import { startI18n } from './lib/i18n.js'

applyTheme()
startI18n()

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
