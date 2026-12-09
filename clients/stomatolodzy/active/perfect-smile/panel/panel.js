import { mountPanel } from '../js/dsaas/client/panel.js';
import { createPanelApi } from '../js/dsaas/client/panel-api.js';
mountPanel(document.getElementById('panel'), createPanelApi());
