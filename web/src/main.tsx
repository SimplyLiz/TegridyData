import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'
import './styles/tokens.css'
import './styles/base.css'
import './styles/layout.css'
import './styles/landing.css'
import './styles/sources.css'
import './styles/chat.css'
import './styles/evidence.css'
import './styles/knowledge.css'
import './styles/admin.css'

const root = document.getElementById('root')
if (!root) throw new Error('Element #root fehlt')
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
