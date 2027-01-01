// Routing Cloudflare Pages dla /api/* (rezerwacja, zmiana terminu, zapytanie o grupę,
// potwierdzenie z panelu, cron przypomnień). Logika jest wspólna dla wszystkich restauracji RSaaS:
// rsaas/server/api.js (build.sh kopiuje rsaas/ do .rsaas/ obok tego folderu).
// Tu zostaje tylko to, co należy do tej strony: wygląd maili.

import { connect } from 'cloudflare:sockets';
import { handleApi } from '../../.rsaas/server/api.js';

const BRAND = { accent: '#C41E1E', background: '#F5EFE3', tagline: 'restauracja i wine bar' };

export const onRequest = (context) => handleApi(context, { brand: BRAND, connect });
