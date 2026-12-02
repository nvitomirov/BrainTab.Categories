# 12. Kreiranje sobe i pridruživanje

Novi igrač prvo bira nadimak i opcioni avatar, a zatim kreira sobu ili joj se pridružuje. Pri povratku sa važećom sesijom koristi postojeći profil. Pozivni link čuva kod sobe tokom izbora nadimka.

```mermaid
sequenceDiagram
    actor Host
    actor Player
    participant Browser as FE domaćina
    participant GuestBrowser as FE gosta
    participant API as ASP.NET Core API
    participant Session as Anonymous session
    participant DB as PostgreSQL
    participant Redis
    participant Hub as SignalR GameHub
    participant Worker as Isporuka događaja

    Host->>Browser: Otvara aplikaciju
    opt Prva poseta domaćina
        Host->>Browser: Bira nadimak i opcioni avatar
        Browser->>API: Šalje podatke za profil
        API->>DB: Upisuje igrača, nadimak i opcioni avatar
        API->>Session: Otvara sesiju za participant_id
        API-->>Browser: Postavlja HttpOnly kolačić sesije
    end

    Host->>Browser: Unosi podešavanja sobe
    Browser->>API: Create room command
    API->>Session: Prepoznaje domaćina po kolačiću
    API->>DB: Kreira sobu i članstvo domaćina sa participant_id
    API->>Redis: Čuva kratkotrajni room cache
    API-->>Browser: Room snapshot i room code
    Browser->>Hub: Pretplata na sobu
    Hub->>DB: Proverava članstvo domaćina pre dodavanja veze u grupu
    Hub-->>Browser: Pretplata potvrđena
    Browser->>API: Učitava trenutno stanje sobe

    Player->>GuestBrowser: Otvara invitation link
    opt Prva poseta pozvanog igrača
        Player->>GuestBrowser: Bira nadimak i opcioni avatar
        GuestBrowser->>API: Šalje podatke za profil
        API->>DB: Upisuje igrača, nadimak i opcioni avatar
        API->>Session: Otvara sesiju za participant_id
        API-->>GuestBrowser: Postavlja HttpOnly kolačić sesije
    end
    GuestBrowser->>API: Join room command
    API->>Session: Prepoznaje igrača po kolačiću
    API->>DB: Učitava sobu po kodu
    API->>API: Poziva Room.Join za participant_id
    alt Novo članstvo
        API->>DB: U istoj transakciji čuva članstvo, verziju sobe i PlayerJoined za isporuku
        DB-->>API: Commit uspešan
    else Igrač je već član
        API->>API: Koristi postojeće članstvo
    end
    API-->>GuestBrowser: Potvrđeno članstvo i stanje sobe
    API->>Redis: Ažurira presence
    GuestBrowser->>Hub: Pretplata uz proveru članstva kao kod domaćina
    Hub-->>GuestBrowser: Pretplata potvrđena
    GuestBrowser->>API: Učitava trenutno stanje sobe
    opt Postoji potvrđeni događaj za isporuku
        Worker->>DB: Čita PlayerJoined
        Worker->>Hub: Šalje događaj grupi sobe
        Hub-->>Browser: PlayerJoined za novu verziju sobe
        Browser->>API: Traži ažurirano stanje sobe
        API-->>Browser: Članovi sa nadimcima i avatarima, broj igrača
        Browser-->>Host: Prikazuje gosta u spisku
    end

    Host->>Browser: Start game
    Browser->>API: Start game command
    API->>DB: Menja room state
    API->>Hub: Objavljuje GameStarted
    Hub-->>Host: GameStarted
    Hub-->>Player: GameStarted
```

## Predlog isporuke događaja PlayerJoined

`Room.Join` vraća `true` kada doda članstvo i tada beleži domenski događaj `PlayerJoined(roomId, memberId)` na agregatu. Kada pronađe postojećeg člana, vraća `false`, a aplikacioni handler vraća trenutno stanje. Odbijen zahtev za punu sobu završava se greškom.

Kada uvedemo perzistenciju, aplikacioni handler će u istoj transakciji sačuvati članstvo, novu verziju sobe i zapis za isporuku događaja (transactional outbox). Provera očekivane verzije sobe štiti poslednje slobodno mesto od dva istovremena upisa. Pri konfliktu handler ponovo učitava sobu i proverava zahtev. Ako za upravljanje stanjima uvedemo MassTransit, razmotrićemo njegov outbox u istom koraku.

Posle potvrde transakcije worker šalje `PlayerJoined(roomId, memberId, roomVersion)` preko SignalR-a svim vezama u grupi te sobe. Zapis označava kao poslat nakon slanja i može ponoviti isporuku pri grešci. API proverava sesiju i aktivno članstvo pri svakoj pretplati na grupu. [SignalR grupe](https://learn.microsoft.com/en-us/aspnet/core/signalr/groups?view=aspnetcore-10.0)

Anin FE sluša `PlayerJoined`. Kada dobije noviju verziju, preko API-ja učita trenutno stanje sobe i zameni prikazani spisak članova. Redove povezuje po `memberId`, tako da dve Ane imaju zasebne redove. Već prikazanu verziju preskače i prihvata samo odgovor koji je bar toliko nov kao stanje koje već prikazuje. Po uspostavljanju ili obnovi veze prvo potvrdi pretplatu, pa učita trenutno stanje. Tako vidi i promene nastale pre pretplate.

[← Indeks dokumentacije](../00-indeks.md)
