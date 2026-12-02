# 09. PostgreSQL model podataka

Veze između anonimnih igrača, sesija pregledača, članstava u sobama, rundi, odgovora, glasova, poena i potvrda.

```mermaid
erDiagram
    PARTICIPANTS ||--o{ PARTICIPANT_SESSIONS : has
    PARTICIPANTS ||--o{ ROOM_MEMBERS : holds
    ROOMS ||--o{ ROOM_MEMBERS : contains
    ROOMS ||--o{ ROOM_COLUMNS : defines
    ROOMS ||--o{ ROUNDS : has
    ROOM_MEMBERS ||--o{ ANSWERS : submits
    ROUNDS ||--o{ ANSWERS : contains
    ROOM_COLUMNS ||--o{ ANSWERS : categorizes
    ANSWERS ||--o{ ANSWER_REVIEWS : receives
    ROOM_MEMBERS ||--o{ ANSWER_REVIEWS : creates
    ROUNDS ||--o{ ROUND_SCORES : produces
    ROOM_MEMBERS ||--o{ ROUND_SCORES : receives
    ROUNDS ||--o{ ROUND_READY : awaits
    ROOM_MEMBERS ||--o{ ROUND_READY : confirms
    EXAMPLE_ENTRIES }o--|| ROOM_COLUMNS : matches
    COMMAND_RECEIPTS }o--|| ROOM_MEMBERS : belongs_to

    PARTICIPANTS {
        uuid id PK
        string nickname "Obavezan nadimak igrača na platformi"
        string avatar_key "Opcioni avatar"
    }

    PARTICIPANT_SESSIONS {
        uuid id PK
        uuid participant_id FK
        string token_hash UK
        timestamp expires_at
    }

    ROOMS {
        uuid id PK
        string code UK
        string status
        uuid host_member_id
        int target_player_count
        int round_duration_seconds
        int review_duration_seconds "Trajanje pregleda po kategoriji"
        int version
        timestamp created_at
        timestamp closed_at
    }

    ROOM_MEMBERS {
        uuid id PK
        uuid room_id FK
        uuid participant_id FK "UNIQUE (room_id, participant_id)"
        string status
        int join_order
        timestamp joined_at
        timestamp last_seen_at
        timestamp left_at
    }

    ROOM_COLUMNS {
        uuid id PK
        uuid room_id FK
        string column_key
        string label
        int position
        boolean is_default
    }

    ROUNDS {
        uuid id PK
        uuid room_id FK
        int round_number
        string letter
        string status
        timestamp started_at
        timestamp ends_at
        uuid review_column_id FK "Aktivna kategorija iz ROOM_COLUMNS"
        timestamp review_ends_at "Rok za aktivnu kategoriju"
        timestamp finalized_at
        int version
    }

    ANSWERS {
        uuid id PK
        uuid round_id FK
        uuid member_id FK
        uuid column_id FK
        string raw_value
        string normalized_value
        timestamp updated_at
    }

    ANSWER_REVIEWS {
        uuid id PK
        uuid answer_id FK
        uuid reviewer_id FK
        string decision
        timestamp created_at
    }

    ROUND_SCORES {
        uuid id PK
        uuid round_id FK
        uuid member_id FK
        int points
        string scoring_reason
    }

    ROUND_READY {
        uuid id PK
        uuid round_id FK
        uuid member_id FK
        timestamp confirmed_at
    }

    EXAMPLE_ENTRIES {
        uuid id PK
        string column_key
        string letter
        string example_text
        boolean active
    }

    COMMAND_RECEIPTS {
        uuid id PK
        uuid member_id FK
        string command_id UK
        string command_type
        string result_hash
        timestamp created_at
    }
```

Veza primera sa kolonom je logička, preko zajedničkog ključa podrazumevane kategorije. Prilikom razrade šeme treba sačuvati poene po ćeliji i spisak učesnika koji su imali pravo glasa, da bi konačan prikaz mogao da objasni rezultat.

## Identitet igrača i povratak u sobu

Pri prvoj poseti igrač bira nadimak i po želji avatar, pre kreiranja sobe ili pridruživanja. Server čuva nadimak u `PARTICIPANTS.nickname`, a ključ izabranog avatara u `PARTICIPANTS.avatar_key`. Ako igrač preskoči izbor avatara, vrednost je `NULL`. Više igrača može koristiti isti nadimak i avatar.

Pri kreiranju profila server izdaje pregledaču kolačić sa nasumičnim tajnim tokenom. U tabeli `PARTICIPANT_SESSIONS` čuva heš tokena, vreme isteka i vezu sa igračem. Pri sledećoj poseti preko važeće sesije učitava postojeći profil.

Kada igrač kreira sobu ili joj se pridruži, dobija članstvo u `ROOM_MEMBERS`. Za prikaz nadimka i avatara u sobi koristi se profil povezan preko `ROOM_MEMBERS.participant_id`. Ograničenje `UNIQUE (room_id, participant_id)` omogućava svakom igraču po jedno članstvo u svakoj sobi.

Kada se igrač vrati u još otvorenu sobu, server prvo pronađe njegovo članstvo po paru `(room_id, participant_id)`. Ako je članstvo i dalje aktivno, igrač nastavlja sa svog mesta i kada je soba puna. Broj zauzetih mesta računa se iz aktivnih članstava, pa osvežavanje stranice ili otvaranje drugog taba zadržava isti broj igrača.

Dok je igrač u sobi, pregledač periodično obnavlja sesiju pre isteka, a server produžava `PARTICIPANT_SESSIONS.expires_at` i rok kolačića. [Pravila obnove sesije i povratka na sačuvano mesto](../05-sekvence/15-prekid-i-povratak.md)

[← Indeks dokumentacije](../00-indeks.md)
