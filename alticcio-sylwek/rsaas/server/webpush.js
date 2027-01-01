// RSaaS. Web Push na samym WebCrypto (Cloudflare Workers, Node 20+). Bez bibliotek.
//   · szyfrowanie treści: RFC 8291 (Message Encryption for Web Push) + RFC 8188 (aes128gcm)
//   · uwierzytelnienie serwera: RFC 8292 (VAPID, JWT ES256)
//   · wysyłka: RFC 8030 (POST na endpoint subskrypcji)
// Nic stąd nie zna restauracji ani gości — dostaje klucze, adres i gotowy tekst.

const enc = new TextEncoder();

// ——— base64url ———

export function b64uEncode(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function b64uDecode(str) {
  if (typeof str !== 'string' || !/^[A-Za-z0-9_-]*$/.test(str)) throw new Error('base64url');
  const pad = '='.repeat((4 - (str.length % 4)) % 4);
  const bin = atob(str.replace(/-/g, '+').replace(/_/g, '/') + pad);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

// ——— VAPID (RFC 8292) ———

/** Klucz publiczny VAPID: 65 bajtów (0x04 ‖ x ‖ y) w base64url. Prywatny: 32 bajty (d) w base64url. */
export function validVapidKeys(publicKey, privateKey) {
  try {
    const pub = b64uDecode(publicKey);
    const priv = b64uDecode(privateKey);
    return pub.length === 65 && pub[0] === 4 && priv.length === 32;
  } catch {
    return false;
  }
}

async function importVapidPrivate(publicKey, privateKey) {
  const pub = b64uDecode(publicKey);
  return crypto.subtle.importKey(
    'jwk',
    { kty: 'EC', crv: 'P-256', x: b64uEncode(pub.slice(1, 33)), y: b64uEncode(pub.slice(33, 65)), d: privateKey, ext: true },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
}

/**
 * Nagłówek Authorization dla endpointu: „vapid t=<JWT>, k=<klucz publiczny>”.
 * aud = źródło (schemat + host) adresu usługi push, exp ≤ 24 h (bierzemy 12 h), sub = mailto: albo https:.
 */
export async function vapidAuthorization({ endpoint, subject, publicKey, privateKey, now = Date.now(), ttlSec = 12 * 3600 }) {
  const aud = new URL(endpoint).origin;
  const header = b64uEncode(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64uEncode(enc.encode(JSON.stringify({ aud, exp: Math.floor(now / 1000) + ttlSec, sub: subject })));
  const signingInput = `${header}.${claims}`;
  const key = await importVapidPrivate(publicKey, privateKey);
  // WebCrypto zwraca podpis ECDSA jako r‖s (64 bajty) — dokładnie format JWT ES256.
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(signingInput)));
  return `vapid t=${signingInput}.${b64uEncode(sig)}, k=${publicKey}`;
}

// ——— Szyfrowanie treści (RFC 8291 + RFC 8188) ———

async function hkdf(ikm, salt, info, length) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

const RECORD_SIZE = 4096;
export const MAX_PAYLOAD_BYTES = 3992; // 4096 − 16 (tag GCM) − 1 (separator) − 86 (nagłówek aes128gcm z kluczem) − zapas

/**
 * Szyfruje `payload` (Uint8Array) dla subskrypcji. Zwraca ciało żądania (aes128gcm, jeden rekord).
 * `ephemeral` ({ publicKey: Uint8Array(65), privateKey: CryptoKey }) i `salt` służą tylko testom (wektor z RFC 8291).
 */
export async function encryptPayload({ payload, p256dh, auth }, { ephemeral, salt } = {}) {
  const uaPublic = b64uDecode(p256dh);
  const authSecret = b64uDecode(auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 4) throw new Error('p256dh');
  if (authSecret.length !== 16) throw new Error('auth');
  if (payload.length > MAX_PAYLOAD_BYTES) throw new Error('payload za długi');

  let asPublic;
  let asPrivate;
  if (ephemeral) {
    asPublic = ephemeral.publicKey;
    asPrivate = ephemeral.privateKey;
  } else {
    const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
    asPrivate = pair.privateKey;
  }
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, asPrivate, 256));

  const theSalt = salt ?? crypto.getRandomValues(new Uint8Array(16));
  // IKM = HKDF(sekret ECDH, sól = auth, info = "WebPush: info" 0x00 ‖ klucz UA ‖ klucz serwera)
  const ikm = await hkdf(ecdh, authSecret, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const cek = await hkdf(ikm, theSalt, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(ikm, theSalt, enc.encode('Content-Encoding: nonce\0'), 12);

  // Ostatni (jedyny) rekord kończy się separatorem 0x02; bez dopełnienia.
  const plaintext = concat(payload, new Uint8Array([2]));
  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, plaintext));

  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, RECORD_SIZE);
  return concat(theSalt, rs, new Uint8Array([asPublic.length]), asPublic, ciphertext);
}

// ——— Wysyłka ———

/**
 * Wysyła jedno powiadomienie. Wynik: 'ok' (2xx) · 'gone' (404/410 — subskrypcja nie istnieje, usuń) · 'failed' (reszta, spróbuje się następnym razem).
 * Nigdy nie rzuca wyjątku.
 */
export async function sendWebPush({ subscription, message, vapid, fetchImpl = fetch, now = Date.now(), ttl = 86400, timeoutMs = 8000 }) {
  try {
    const body = await encryptPayload({
      payload: enc.encode(JSON.stringify(message)), p256dh: subscription.p256dh, auth: subscription.auth,
    });
    const authorization = await vapidAuthorization({ endpoint: subscription.endpoint, ...vapid, now });
    const res = await fetchImpl(subscription.endpoint, {
      method: 'POST',
      headers: {
        authorization,
        'content-encoding': 'aes128gcm',
        'content-type': 'application/octet-stream',
        ttl: String(ttl),
        urgency: 'normal',
      },
      body,
      signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined,
    });
    if (res.status >= 200 && res.status < 300) return 'ok';
    if (res.status === 404 || res.status === 410) return 'gone';
    console.error('Push HTTP', res.status);
    return 'failed';
  } catch (err) {
    // Bez adresu endpointu i bez treści: endpoint to „hasło” do urządzenia.
    console.error('Push', err?.name ?? 'błąd');
    return 'failed';
  }
}
