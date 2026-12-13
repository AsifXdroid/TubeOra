import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './index.css'
import FeedbackLayer from './dev/FeedbackLayer'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
    {/* Dev-only long-press feedback for the live preview; excluded from
        production builds (import.meta.env.DEV is false there). */}
    {import.meta.env.DEV && <FeedbackLayer />}
  </React.StrictMode>,
)
