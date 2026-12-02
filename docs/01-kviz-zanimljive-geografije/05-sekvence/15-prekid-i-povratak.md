# 15. Prekid veze i ponovno povezivanje

Kako se browser posle prekida vraća u fazu koja je trenutno zabeležena na serveru.

```mermaid
sequenceDiagram
    participant Browser as React frontend
    participant Hub as SignalR
    participant API as ASP.NET Core API
    participant DB as PostgreSQL

    Browser->>Hub: WebSocket connection
    Hub-->>Browser: Connected

    loop Dok je igrač u sobi, pre isteka sesije
        Browser->>API: HTTP zahtev za obnovu sa kolačićem
        API->>DB: Produžava rok ako sesija još važi
        alt Obnova uspela
            API-->>Browser: Postavlja novi rok kolačića
        else Sesija istekla
            API-->>Browser: 401, potrebna je važeća sesija
        end
    end

    Browser->>Hub: Connection lost
    Browser->>Browser: Prikazuje reconnect stanje

    Browser->>Hub: Pokušava reconnect

    alt Reconnect uspešan
        Hub-->>Browser: Reconnected
        Browser->>API: Resync room snapshot
    else Reconnect neuspešan
        Browser->>API: HTTP resync fallback
    end

    API->>DB: Proverava sesiju, sobu i članstvo
    alt Važeća sesija, otvorena soba i aktivno članstvo
        API-->>Browser: Trenutno stanje sobe za postojećeg člana
    else Sesija istekla
        API-->>Browser: 401, potrebna je važeća sesija
    else Soba zatvorena ili članstvo završeno
        API-->>Browser: Povratak na to mesto je završen
    end
```

**Obnova tokom igre.** Dok je igrač u sobi, pregledač periodično šalje zahtev za obnovu, uključujući vreme čekanja i prikaz rezultata. Pri obnovi server proverava da sesija još važi i pomera rok unapred. Trajanje obnovljene sesije treba da pokrije najmanje interval do sledeće obnove i ceo period za povratak posle prekida. Tako broj odigranih rundi ne ograničava trajanje aktivne sesije.

**Istek i zauzeto mesto.** Od trenutka isteka server odbija komande i obustavlja isporuku podataka preko veza koje koriste tu sesiju. Kada igrač izgubi poslednju važeću vezu, njegovo mesto ostaje rezervisano tokom perioda za povratak. Ako je taj period već počeo zbog prekida mreže, prvobitni rok i dalje važi. Za povratak na isto mesto potrebna je važeća sesija istog učesnika. Ako je jedini kolačić istekao, korisnik može dobiti novi anonimni identitet i zatražiti novo mesto prema pravilima ulaska u sobu.

**Kraj perioda za povratak.** Ako se igrač ne vrati, članstvo se označava kao završeno i mesto se oslobađa. Ako je otišao domaćin, ulogu preuzima najranije pristigli aktivni član. Raniji odgovori i poeni ostaju vezani za prvobitno članstvo. Trajanje perioda za povratak je otvorena postavka pilota. [Pravila pilota](../08-plan/21-pravila-i-obim.md)

[← Indeks dokumentacije](../00-indeks.md)
