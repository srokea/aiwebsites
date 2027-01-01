/**
 * Numer próby wysyłki. Ten sam dla dokładnie tych samych danych, także po błędzie sieci albo serwera:
 * nie wiemy wtedy, czy zapis się udał, a baza po numerze poznaje powtórkę i nie zapisuje drugi raz.
 * Zmienione dane (np. inna godzina) = nowy numer, inaczej gość dostałby potwierdzenie starego terminu.
 */
export function createAttempt(newId = () => crypto.randomUUID()) {
  let last = null;
  return {
    idFor(payload) {
      const key = JSON.stringify(payload);
      if (last?.key !== key) last = { key, id: newId() };
      return last.id;
    },
    /** Po odpowiedzi: numer zostaje tylko, gdy nie wiadomo, czy zapis się udał. */
    settle(code) {
      if (!['network', 'server', 'captcha'].includes(code)) last = null;
    },
  };
}
