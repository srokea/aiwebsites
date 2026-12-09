// Formularz DSaaS (wyjęty z index.html; CSP bez 'unsafe-inline'). Importy względem js/.
import { TURNSTILE_SITE_KEY, LOCATIONS, REVIEW_CONSENT } from './config.js';
import { mountRequest } from './dsaas/client/request.js';
const el = document.getElementById('request-app');
if (el) mountRequest(el, { config: { TURNSTILE_SITE_KEY, LOCATIONS, REVIEW_CONSENT }, privacyUrl: 'privacy.html' });
