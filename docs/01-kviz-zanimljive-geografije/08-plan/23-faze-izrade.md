# 23. Faze izrade prototipa

| Redosled | Posao | Provera faze |
|---|---|---|
| 1. Pravila | Potvrditi parametre pilota, alfabet, limite, politiku odlaska i povratka. Pripremiti proverene primere po koloni i slovu. | Na jednom tipičnom i jednom spornom primeru može ručno da se utvrdi ishod. |
| 2. Osnova | Postaviti React/Vite i .NET rešenje, lokalni PostgreSQL i Redis, migracije, seed i CI. | Iz praznog okruženja prolaze buildovi, migracija i osnovna provera API-ja. |
| 3. Domen | Model sobe i runde, skup glasača, rokovi, normalizacija, bodovanje, rezultat po ćeliji i idempotentne komande. | Deterministički testovi domena prolaze uz kontrolisani sat. |
| 4. Soba | Anonimna sesija, create/join, validacija, deljenje linka, ručni kod, lobby i dozvole hosta. | Dva nezavisna browsera vide istu sobu. Osvežavanje stranice zadržava identitet. |
| 5. Runda | Start, rok za unos, privatni odgovori, prikaz čuvanja i prelaz u pregled. | Na isteku runde server odbija kasnu izmenu čak i posle pauze workera. |
| 6. Pregled i rezultat | Glasovi, timeout, poeni, predlozi, rangiranje i sledeća runda. | Mešovita partija daje očekivane rezultate 0/5/10 i jednu novu rundu. |
| 7. Oporavak | Ponovno povezivanje i pretplata, usklađivanje snapshot-a, retry, odlazak hosta i cleanup. | Dva taba, izgubljen odgovor komande i restart instance ostavljaju konzistentno stanje. |
| 8. Pilot | Staging, browser matrica, smoke, opterećenje, proba povratka verzije i pilot sa stvarnim igračima. | Izveštaj beleži rezultate, uslove merenja i odluku o objavi. |

Poslovne tokove razvijati vertikalno. Za svaku funkciju povezati UI, API, pravila, skladištenje, vidljive događaje i test koji prolazi kroz isti tok kao igrač.

[← Indeks dokumentacije](../00-indeks.md)
