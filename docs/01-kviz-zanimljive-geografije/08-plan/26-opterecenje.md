# 26. Load, stress, soak i oporavak

Svrha testa je da se meri kompletna partija pod opterećenjem. HTTP zahtevi proveravaju komande, dok simulirani igrači sa SignalR klijentom održavaju veze, ulaze u grupu i potvrđuju primljenu verziju. Mali broj Playwright sesija meri iskustvo stvarnog korisnika.

| Proba | Opterećenje | Šta proveriti |
|---|---|---|
| Referentni load | 10 minuta postepeno do 100 soba sa po 4 igrača, zatim 30 minuta na tom nivou | Komande, istek, glasanje, poeni i ready po sobi |
| Kratak skok | Nagli porast na 2–3 puta referentno opterećenje i povratak | Kašnjenje, greške, zaostatak workera i oporavak |
| Stress | Postepeno povećanje unutar dozvoljenog kapaciteta staginga | Prvo usko grlo i opterećenje pri kojem ciljevi prestaju da važe |
| Soak | Produžena sesija sa uzastopnim rundama, meriti i browser tokom najmanje 20 rundi | Rast memorije, broj konekcija, istek TTL-a i zaključani resursi |
| Reconnect | Privremeno odvojiti 5–10% simuliranih igrača tokom čuvanja i glasanja | Dupli retry, obnova članstva i sinhronizacija verzije |

Predloženi alati su k6 za HTTP saobraćaj i simulator igrača za SignalR. Koristiti izolovani staging i sintetičke sobe. Beležiti karakteristike instanci, broj aktivnih igrača i stvarno postignut broj komandi po sekundi da bi dva merenja bila uporediva.

## Ciljevi predloženi za pilot

- Najmanje 99% očekivano uspešnih komandi i 99% uspešnih ponovnih povezivanja. Namerno kasni ili nevažeći zahtevi ocenjuju se prema očekivanom odbijanju.
- p95 komande ispod 500 ms, a p95 prenosa promene do browsera ispod 2 s. Beležiti i p50 i p99.
- Prelaz najkasnije 5 s od roka uz trenutno odbijanje zakasnelog unosa. Lobby kao početni cilj prikazati za manje od 3 s na dokumentovanoj dobroj mobilnoj mreži.
- Nula duplih rezultata, mešanja podataka između soba i trajno zaglavljenih soba.

Izveštaj prilaže greške komandi, kašnjenje workera, CPU i veze PostgreSQL-a, čekanje na zaključavanja, Redis latenciju, SignalR reconnect i memoriju procesa. Posle prekida proveriti stvarne zapise testnih soba i rezultate uporediti sa očekivanim.

[← Indeks dokumentacije](../00-indeks.md)
