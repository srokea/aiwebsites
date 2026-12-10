#!/usr/bin/env node
// Generuje parę kluczy VAPID dla powiadomień push (RFC 8292). Wypisuje na ekran, NICZEGO nie zapisuje.
//   node rsaas/scripts/vapid-keys.mjs
// Publiczny → zmienna VAPID_PUBLIC_KEY (może być jawna), prywatny → VAPID_PRIVATE_KEY (Secret w Cloudflare Pages).
// Ta sama para na wszystkich stronach RSaaS albo osobna na restaurację; zmiana pary wyłącza istniejące
// subskrypcje (obsługa musi ponownie kliknąć „Włącz powiadomienia”). Nie wklejaj klucza prywatnego do repo ani czatu.
import { webcrypto as crypto } from 'node:crypto';

const b64u = (bytes) => Buffer.from(bytes).toString('base64url');

const { privateKey, publicKey } = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const jwk = await crypto.subtle.exportKey('jwk', privateKey);
const pub = new Uint8Array(await crypto.subtle.exportKey('raw', publicKey));

console.log(`VAPID_PUBLIC_KEY=${b64u(pub)}`);
console.log(`VAPID_PRIVATE_KEY=${jwk.d}`);
console.log('VAPID_SUBJECT=mailto:<skrzynka-agencji>   # wpisz własny adres, np. mailto:kontakt@example.com');
