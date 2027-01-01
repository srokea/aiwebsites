// Routing Cloudflare Pages dla /api/* (rezerwacje i zamówienia). Wspólna logika: rsaas/server/api.js,
// którą build.sh kopiuje do .rsaas/. Tu zostaje tylko wygląd maili tej strony.
import { connect } from 'cloudflare:sockets';
import { handleApi } from '../../.rsaas/server/api.js';

const BRAND = { accent: '#B5211D', background: '#EDF3F3', tagline: 'pizzeria w Piotrkowie Trybunalskim' };

export const onRequest = (context) => handleApi(context, { brand: BRAND, connect });
