# 22. Projekti, biblioteke i ugovori

## Organizacija repozitorijuma

| Predloženi projekat | Uloga | Ključni tipovi ili biblioteke |
|---|---|---|
| apps/web | React SPA, mobilni i desktop prikaz | TypeScript, Vite, React Router, React Hook Form, Zod |
| apps/web — stanje i transport | HTTP komande, snapshot sobe, lokalni draft, veza uživo | TanStack Query, Zustand, SignalR JavaScript klijent, SessionService, RoomApi, RealtimeService, ServerTimer |
| GeographyQuiz.Api | REST, autorizacija, prijava na grupu sobe i isporuka događaja | ASP.NET Core, GameHub, middleware za greške i ograničavanje zahteva |
| GeographyQuiz.Contracts | Ulazne komande, odgovor komande, snapshot i događaji | Identitet komande, identitet runde, verzija stanja, greške validacije |
| GeographyQuiz.Application | Obrada korisničkih namera | CreateRoom, JoinRoom, StartGame, SaveAnswer, SubmitReview, FinalizeRound, ContinueGame, LeaveRoom, Resync |
| GeographyQuiz.Domain | Pravila bez mreže i baze | Room, Round, GameStateMachine, RoomPolicy, ReviewPolicy, AnswerNormalizer, ScoreCalculator, izbor primera |
| GeographyQuiz.Infrastructure | Baza, migracije, transakcije, Redis i objavljivanje | Predloženi adapteri su EF Core sa Npgsql, StackExchange.Redis i Microsoft.AspNetCore.SignalR.StackExchangeRedis |
| GeographyQuiz.Worker | Rokovi rundi, zakašnjeli prelazi, napuštene sobe | .NET BackgroundService, isti aplikacioni handleri kao u API-ju |
| Test projekti | Domen, API, pravi PostgreSQL i Redis, frontend i ceo tok | Predlog za .NET su xUnit, WebApplicationFactory i Testcontainers. Za web su planirani Vitest, React Testing Library i Playwright. |

## Ekrani i sinhronizacija

Novi igrač prvo bira nadimak i opcioni avatar. Zatim može da kreira sobu ili joj se pridruži. Pozivna ruta zadržava kod sobe dok novi igrač bira profil, a za igrača sa važećom sesijom koristi postojeći profil. Lobby prikazuje igrače i poziv. Ekran runde ima slovo, preostalo vreme i polja sa statusom čuvanja. Pregled ima autora, odgovor i dve odluke. Rezultati prikazuju bodove po koloni i potvrde za nastavak. Na telefonu se polja i rezultati slažu vertikalno, na širokom ekranu mogu da koriste tabelu.

API prepoznaje anonimnu sesiju preko bezbednog HttpOnly kolačića. Proverava članstvo i dozvole po komandi, čitanju i pretplati. Pre pregleda, samo autor može da dobije svoj tekst odgovora. Deljeni SignalR događaj nosi promenu javne faze ili verzije. Posle ponovnog povezivanja klijent ponovo pristupa autorizovanoj grupi i učitava personalizovan snapshot. Zaštićeni odgovori zahtevaju privatnu politiku keširanja.

Trajno stanje, rokovi, poeni i potvrde komandi pripadaju PostgreSQL-u. Redis drži kratkotrajne podatke o prisutnosti, keš i koordinaciju između instanci. Rezultat se objavljuje tek posle uspešne transakcije. Propušteno obaveštenje rešava se ponovnim čitanjem baze preko API-ja. Worker koji radi u posebnom procesu koristi isti konfigurisani SignalR backplane za objavljivanje ili objavljivanje delegira API procesu.

## Izvori iz plana

[SignalR Redis backplane](https://learn.microsoft.com/aspnet/core/signalr/redis-backplane) · [ASP.NET Core hosted services](https://learn.microsoft.com/aspnet/core/fundamentals/host/hosted-services) · [Vite](https://vite.dev/guide/) · [Playwright](https://playwright.dev/docs/intro)

[← Indeks dokumentacije](../00-indeks.md)
