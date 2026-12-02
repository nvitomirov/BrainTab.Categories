# Kviz zanimljive geografije — indeks dokumentacije

Predlog arhitekture za responzivnu web igru koja se otvara iz pozivnog linka. React prikazuje igru, ASP.NET Core obrađuje komande, SignalR šalje promene učesnicima, PostgreSQL čuva stanje partije, a Redis povezuje serverske instance i beleži prisutnost.

Dijagrami **01–20** prate numeraciju iz razgovora. Dokumenti **21–27** sadrže pravila, plan izrade i postupke za proveru i isporuku. Svaki dijagram se može otvoriti pojedinačno u Markdown pregledu koji podržava Mermaid.

## 01. Pregled sistema

- [01. Kontekst sistema](01-pregled/01-kontekst.md)
- [02. Kontejneri sistema](01-pregled/02-kontejneri.md)

## 02. Komponente i projekti

- [03. React komponente](02-komponente/03-react-komponente.md)
- [04. Funkcionalne celine frontenda](02-komponente/04-react-funkcionalnosti.md)
- [05. ASP.NET Core komponente](02-komponente/05-dotnet-komponente.md)
- [06. Projekti u .NET rešenju](02-komponente/06-dotnet-projekti.md)

## 03. Tok i model podataka

- [07. Tok podataka](03-podaci/07-tok-podataka.md)
- [08. Uloge Redis-a](03-podaci/08-redis.md)
- [09. PostgreSQL model podataka](03-podaci/09-postgresql-er.md)

## 04. Stanja i tok igre

- [10. Stanja sobe i runde](04-tok-igre/10-stanja-sobe.md)
- [11. Životni ciklus runde](04-tok-igre/11-zivotni-ciklus-runde.md)

## 05. Sekvence između učesnika

- [12. Kreiranje sobe i pridruživanje](05-sekvence/12-kreiranje-i-ulazak.md)
- [13. Unos odgovora i početak pregleda](05-sekvence/13-igranje-i-pregled.md)
- [14. Bodovanje, rezultati i nastavak](05-sekvence/14-bodovanje-i-nastavak.md)
- [15. Prekid veze i ponovno povezivanje](05-sekvence/15-prekid-i-povratak.md)
- [16. Ponovno slanje iste komande](05-sekvence/16-ponavljanje-komande.md)

## 06. Deployment i okruženja

- [17. Deployment](06-isporuka/17-deployment.md)
- [18. Lokalno, staging i produkcijsko okruženje](06-isporuka/18-okruzenja.md)

## 07. Arhitektura testiranja

- [19. Provere od pull requesta do produkcije](07-testiranje/19-test-pipeline.md)
- [20. Pokrivenost po slojevima](07-testiranje/20-pokrivenost.md)

## 08. Plan izrade i provere prototipa

- [21. Pravila i obim MVP-a](08-plan/21-pravila-i-obim.md)
- [22. Projekti, biblioteke i ugovori](08-plan/22-projekti-i-biblioteke.md)
- [23. Faze izrade prototipa](08-plan/23-faze-izrade.md)
- [24. Plan funkcionalnih i tehničkih testova](08-plan/24-test-plan.md)
- [25. Smoke test na stagingu](08-plan/25-smoke-test.md)
- [26. Load, stress, soak i oporavak](08-plan/26-opterecenje.md)
- [27. Isporuka, nadzor i povratak verzije](08-plan/27-isporuka-i-povratak.md)

## Podela odgovornosti

| Komponenta | Odgovornost |
|---|---|
| React | UI, routing, lokalni draft, prikaz stanja |
| REST API | Komande i query zahtevi |
| SignalR | Distribucija realtime događaja |
| ASP.NET Core | Auth, validacija, orchestration i poslovne komande |
| Domain layer | Pravila igre i scoring |
| PostgreSQL | Trajno i authoritative stanje |
| Redis | Backplane, cache, presence, rate-limit i lockovi |
| Round worker | Istek runde, finalizacija i cleanup |
| Playwright | Browser E2E testovi |
| CI/CD | Build, test, deploy i migracije |

## Istorijski izvor

[Početna specifikacija igre od 22. novembra 2026.](../superpowers/specs/2026-11-22-kviz-zanimljive-geografije-design.md) opisuje pravila MVP-a i prethodni tehnološki predlog. Za tehničke odluke ovog prototipa merodavan je ovde dokumentovan stack.
