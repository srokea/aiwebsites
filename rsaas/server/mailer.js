// RSaaS. Jedno miejsce wysyłki maili. Wybór kanału ze zmiennych środowiskowych strony:
//
//   RESEND_API_KEY + MAIL_FROM   → Resend (docelowo: domena agencji z SPF/DKIM/DMARC, TODO.md pkt 3)
//                                  MAIL_FROM np. rezerwacje@<domena-agencji>.pl, nazwa nadawcy = nazwa restauracji,
//                                  REPLY_TO = skrzynka restauracji (tam trafia „Odpowiedz” gościa)
//   SMTP_USER + SMTP_PASSWORD    → Gmail restauracji przez SMTP (dotychczasowy sposób, zapas)
//
// Bez żadnego z nich send() rzuca błąd — rezerwacje działają, maile nie wychodzą.

import { sendMail as sendSmtp } from './smtp.js';

const encoder = new TextEncoder();
function base64(text) {
  let binary = '';
  for (const byte of encoder.encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

const ADDRESS_RE = /^[A-Za-z0-9._%+'-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;

/** Nazwa nadawcy bez znaków, które rozbiłyby nagłówek „Nazwa <adres>”. */
const cleanName = (name) => String(name ?? '').replace(/[\r\n"<>]/g, ' ').trim().slice(0, 80) || 'Rezerwacje';

/**
 * @param {object} env  zmienne Cloudflare Pages
 * @param {{ connect?: Function, fetch?: Function }} io  cloudflare:sockets (SMTP) i fetch (Resend) — podmieniane w testach
 */
export function createMailer(env, { connect, fetch: doFetch = globalThis.fetch } = {}) {
  const resend = Boolean(env.RESEND_API_KEY && env.MAIL_FROM);
  const smtp = Boolean(env.SMTP_USER && env.SMTP_PASSWORD && connect);
  const defaultReplyTo = ADDRESS_RE.test(env.REPLY_TO ?? '') ? env.REPLY_TO : undefined;

  return {
    channel: resend ? 'resend' : smtp ? 'smtp' : null,

    /** { fromName, to, replyTo?, subject, text, html, attachments?: [{ filename, contentType, content }] } */
    async send({ fromName, to, replyTo, subject, text, html, attachments = [] }) {
      if (!ADDRESS_RE.test(to ?? '')) throw new Error('Mail: niepoprawny adres odbiorcy');
      if (replyTo && !ADDRESS_RE.test(replyTo)) replyTo = undefined;

      if (resend) {
        if (!ADDRESS_RE.test(env.MAIL_FROM)) throw new Error('Mail: niepoprawny MAIL_FROM');
        const res = await doFetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
          signal: AbortSignal.timeout(8000),
          body: JSON.stringify({
            from: `${cleanName(fromName)} <${env.MAIL_FROM}>`,
            to: [to],
            ...((replyTo ?? defaultReplyTo) && { reply_to: replyTo ?? defaultReplyTo }),
            subject,
            text,
            html,
            headers: { 'Auto-Submitted': 'auto-generated' },
            ...(attachments.length && {
              attachments: attachments.map((a) => ({ filename: a.filename, content: base64(a.content), content_type: a.contentType })),
            }),
          }),
        });
        if (!res.ok) {
          // treść błędu Resend nie zawiera klucza; ucinamy na wszelki wypadek
          throw new Error(`Resend ${res.status}: ${(await res.text()).slice(0, 200)}`);
        }
        return;
      }

      if (smtp) {
        await sendSmtp({
          connect,
          host: 'smtp.gmail.com',
          port: 465,
          username: env.SMTP_USER,
          password: env.SMTP_PASSWORD.replaceAll(' ', ''),
          from: { name: cleanName(fromName), email: env.SMTP_USER },
          to,
          replyTo,
          subject,
          text,
          html,
          attachments,
        });
        return;
      }

      throw new Error('Mail: brak RESEND_API_KEY/MAIL_FROM i SMTP_USER/SMTP_PASSWORD');
    },
  };
}
