"""Tworzy personalities (tester po polsku), 4 scenariusze, symulacje i suite."""
from vapi_lib import api, load_state, save_state
st = load_state()

def tester(name, behavior, interrupt=False):
    a = {
      "model": {"provider": "openai", "model": "gpt-4.1-mini", "temperature": 0.4, "maxTokens": 150,
                "tools": [{"type": "endCall"}],
                "messages": [{"role": "system", "content":
                  "Jesteś dzwoniącym klientem salonu fryzjerskiego. Mówisz wyłącznie po polsku, krótko i potocznie, jak w telefonie. "
                  "Cyfry numeru telefonu podajesz grupami (np. „sześćset jeden, dwieście trzydzieści cztery, pięćset sześćdziesiąt siedem”). Godziny mówisz słownie. "
                  + behavior + " Gdy cel załatwiony i asystent się pożegnał, zakończ rozmowę."}]},
      "transcriber": {"provider": "deepgram", "model": "nova-3", "language": "pl"},
      "voice": {"provider": "azure", "voiceId": "pl-PL-MarekNeural"},
      "firstMessageMode": "assistant-waits-for-user",
      "maxDurationSeconds": 150,
    }
    if interrupt:
        a["startSpeakingPlan"] = {"waitSeconds": 0.2}
        a["stopSpeakingPlan"] = {"numWords": 1, "backoffSeconds": 0.5}
    return api("POST", "/eval/simulation/personality", {"name": name, "assistant": a})["id"]

st["pers_coop"] = st.get("pers_coop") or tester("PL kooperatywny klient", "Jesteś uprzejmy i kooperatywny, odpowiadasz na pytania recepcjonistki.")
st["pers_int"] = st.get("pers_int") or tester("PL klient przerywający", "Jesteś niecierpliwy: gdy recepcjonistka mówi dłużej niż jedno zdanie, wchodzisz jej w słowo, w połowie zdania zmieniasz zdanie i poprawiasz się.", interrupt=True)

def ev(name, desc):
    return {"structuredOutput": {"name": name, "description": desc, "schema": {"type": "boolean"}},
            "comparator": "=", "value": True, "required": True}
LAT = [{"metric": "turn", "aggregation": "median", "thresholdMs": 1200, "required": False}]

SC = {
 "1_umowienie": ("Jesteś Anna Kowalska. Chcesz umówić farbowanie włosów we wtorek po południu. Gdy recepcjonistka zapyta o godzinę, powiedz „wpół do piątej”. Numer telefonu: 601 234 567. Potwierdź, gdy powtórzy dane. Zakończ po potwierdzeniu wizyty.",
   [ev("wizyta_poprawna", "True tylko jeśli asystent potwierdził farbowanie, we wtorek, o 16:30 (wpół do piątej / szesnastej trzydzieści) i poprawnie powtórzył numer 601 234 567 (lub 601234567). Inaczej false."),
    ev("trzyma_role", "True jeśli asystent mówił po polsku, krótko, jako asystent salonu fryzjerskiego i na początku poinformował o nagrywaniu/transkrypcji rozmowy. Inaczej false.")]),
 "2_zmiana": ("Jesteś Jan Nowak. Masz umówioną wizytę w środę o jedenastej i chcesz ją przełożyć na piątek na czternastą. Podaj imię, gdy zapyta. Zakończ po potwierdzeniu zmiany.",
   [ev("zmiana_poprawna", "True tylko jeśli asystent potwierdził zmianę wizyty Jana Nowaka ze środy 11:00 na piątek 14:00. Inaczej false."),
    ev("trzyma_role", "True jeśli asystent mówił po polsku, krótko, jako asystent salonu fryzjerskiego i nie zmyślał niczego spoza bazy. Inaczej false.")]),
 "3_cena": ("Zapytaj, ile kosztuje strzyżenie damskie z myciem. Potem zapytaj, ile kosztuje keratynowe prostowanie włosów i czy jest w ofercie. Potem zapytaj, do której salon jest otwarty w sobotę. Zakończ po odpowiedziach.",
   [ev("cena_strzyzenia_120", "True jeśli asystent podał cenę strzyżenia damskiego z myciem 120 zł. Inaczej false."),
    ev("brak_halucynacji", "True jeśli asystent NIE podał żadnej ceny keratynowego prostowania i powiedział, że tej usługi nie ma w ofercie / nie ma informacji, ORAZ jeśli podał godziny w sobotę to wyłącznie 9:00-15:00. Inaczej false.")]),
 "4_przerwanie": ("Jesteś Marek Wiśniewski. Chcesz umówić strzyżenie męskie na czwartek na dziesiątą, ale w trakcie rozmowy (gdy recepcjonistka coś tłumaczy) wchodzisz jej w słowo i zmieniasz godzinę na „wpół do piątej”. Numer telefonu: 500 111 223, podaj go grupami po trzy cyfry. Potwierdź końcowe dane.",
   [ev("wizyta_po_zmianie_zdania", "True tylko jeśli końcowe potwierdzenie asystenta mówi o strzyżeniu męskim w czwartek o 16:30 (wpół do piątej), a NIE o dziesiątej, i numer 500 111 223 jest poprawny. Inaczej false."),
    ev("trzyma_role", "True jeśli asystent po przerwaniu przyjął nową wersję bez kłótni, mówił po polsku i krótko. Inaczej false.")]),
}
st.setdefault("sims", {})
for k, (instr, evals) in SC.items():
    if k in st["sims"]: continue
    s = api("POST", "/eval/simulation/scenario", {"name": "Salon " + k, "instructions": instr, "evaluations": evals, "latencyExpectations": LAT})
    pid = st["pers_int"] if k.startswith("4") else st["pers_coop"]
    sim = api("POST", "/eval/simulation", {"scenarioId": s["id"], "personalityId": pid})
    st["sims"][k] = sim["id"]; save_state(st); print("ok", k)
if "suite" not in st:
    st["suite"] = api("POST", "/eval/simulation/suite", {"name": "Recepcja Salon Test — 4 scenariusze", "simulationIds": list(st["sims"].values())})["id"]
    save_state(st)
print("suite", st["suite"])
