# 13. Unos odgovora i početak pregleda

Po isteku unosa server otvara kategorije za pregled redom. Svi igrači istovremeno vide odgovore iz aktivne kategorije i imaju isti serverski rok od 15 sekundi.

```mermaid
sequenceDiagram
    actor Player
    participant Browser as React frontend
    participant API as ASP.NET Core API
    participant Domain as Domain services
    participant DB as PostgreSQL
    participant Hub as SignalR GameHub
    participant Worker as Round worker
    participant Redis

    Player->>Browser: Unosi odgovor
    Browser->>API: Save answer command
    API->>Domain: Validira round state
    Domain->>DB: Upisuje ili menja odgovor
    DB-->>API: Success
    API-->>Browser: Answer saved

    Worker->>DB: Pronalazi istekle runde
    Worker->>Redis: Acquires round lock
    Worker->>DB: Zaključava odgovore
    Worker->>DB: Menja status u Review
    Worker->>Hub: Objavljuje početak pregleda

    loop Za svaku kategoriju po redosledu sobe
        Worker->>DB: Otvara kategoriju sa rokom od 15 sekundi
        Worker->>Hub: Objavljuje aktivnu kategoriju i rok
        Hub-->>Browser: Promenjena je aktivna kategorija
        Browser->>API: Učitava odgovore svih igrača iz aktivne kategorije
        API-->>Browser: Odgovori i rok pregleda

        opt Igrač želi da glasa pre isteka roka
            Player->>Browser: Prihvata ili odbija tuđi odgovor
            Browser->>API: Šalje glas
            API->>Domain: Proverava pravo glasa, kategoriju i rok
            Domain->>DB: Upisuje glas
            DB-->>API: Glas je sačuvan
            API-->>Browser: Potvrđuje upis glasa
        end

        Worker->>DB: Po isteku roka završava pregled kategorije
    end
```

Popunjeni odgovor ostaje prihvaćen dok broj glasova za odbijanje ne pređe polovinu svih ostalih igrača sa pravom glasa. Na primer, dva odbijanja od četiri moguća ostavljaju odgovor prihvaćenim, čak i ako preostala dva igrača preskoče glasanje. Server odbija glasove koji stignu u trenutku isteka ili kasnije. Odsustvo glasa ne sprečava prelaz na sledeću kategoriju.

[← Indeks dokumentacije](../00-indeks.md)
