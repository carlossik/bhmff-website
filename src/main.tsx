import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App'
import './styles.css'
import './lib/supabaseClient'
import { SaasAnalyticsConsent } from './components/analytics/SaasAnalyticsConsent'
import { initialiseSaasAnalytics } from './lib/saasAnalytics'

const privateRegistrationRoute = location.pathname === '/register/player'
if (!privateRegistrationRoute) initialiseSaasAnalytics()

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
    <React.StrictMode>
        <BrowserRouter>
            <App />
        </BrowserRouter>
        {!privateRegistrationRoute && <SaasAnalyticsConsent />}
    </React.StrictMode>,
)