// Routing Cloudflare Pages dla /api/* (prośba o termin, potwierdzenie z panelu, wypis, cron maili).
// Logika leży w dsaas/server/api.js (build.sh kopiuje rsaas/ i dsaas/ do .dsaas/ obok tego folderu).
// Tu zostaje tylko to, co należy do tej strony: wygląd maili.

import { connect } from 'cloudflare:sockets';
import { handleApi } from '../../.dsaas/dsaas/server/api.js';

const BRAND = { accent: '#0F6F66', background: '#FFFFFF', tagline: '' };

export const onRequest = (context) => handleApi(context, { brand: BRAND, connect });
