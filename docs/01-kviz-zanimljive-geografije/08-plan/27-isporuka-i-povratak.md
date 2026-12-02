# 27. Isporuka, nadzor i povratak verzije

## Okruženja i izdanje

1. Lokalno pokrenuti React dev server, .NET API i worker uz zasebne instance PostgreSQL-a i Redis-a. Pripremiti ponovljiv testni seed.
2. Na pull requestu proveriti frontend tipove, lint i build, .NET build, domen, API ugovore, integraciju, migracije i Playwright tok. Verzije frontenda, API-ja, workera i migracija povezati sa istom revizijom izvora.
3. Na staging prvo primeniti kompatibilnu migraciju. Isporučiti API i worker pa statički React build. Obezbediti HTTPS, SPA fallback za pozivni URL, prosleđivanje SignalR konekcija, kao i odgovarajući afinitet sesije ako se koristi više instanci sa pregovaranjem transporta.
4. Proveriti dostupnost, pristup bazi, rad workera, saobraćaj između instanci i smoke scenario. Izvršiti dogovorene provere opterećenja. Zabeležiti rezultate uz verziju kandidata.
5. Posle odobrenja preneti iste artefakte na produkciju sa produkcijskom konfiguracijom. Proveriti stanje rezervne kopije, ulaz preko direktnog linka, jednu kontrolnu partiju i greške nakon objave.

## Nadzor i povratak

Pratiti trajanje i greške komandi, broj aktivnih SignalR veza, reconnect, broj soba po fazi, vreme od roka do prelaza i trajanje transakcija. Za praćenje toka povezati identifikatore sobe, runde i komande. Podaci o sesiji, tajne i tekst odgovora moraju ostati izvan logova.

Ako izdanje narušava igru, zaustaviti dalju promociju i vratiti prethodni frontend, API i worker koji su kompatibilni sa aktivnom šemom. Proveriti postojeću sobu i kreiranje nove. Ako je izvor problema u migraciji, izabrati proverenu korektivnu migraciju ili proceduru oporavka uz procenu podataka nastalih posle izdanja. Zaključene rezultate sačuvati. Destruktivne izmene šeme planirati tek nakon isteka kompatibilnog prelaznog perioda.

## Uslovi za pilot

Poziv i refresh rade na telefonu i desktopu. Svi učesnici dele isti rok i slovo. Tuđi odgovori ostaju privatni do pregleda. Server daje proverljivih 0, 5 ili 10 poena. Ponovljene komande i gubitak veze ostavljaju konzistentne rezultate. Smoke i stres provere ispunjavaju dogovorene ciljeve, a tim je na stagingu proverio povratak verzije.

[← Indeks dokumentacije](../00-indeks.md)
