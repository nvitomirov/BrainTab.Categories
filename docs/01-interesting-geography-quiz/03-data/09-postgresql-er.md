# 09. PostgreSQL data model

Relationships among anonymous players, browser sessions, room memberships, rounds, answers, votes, scores, and confirmations.

```mermaid
%%{init: {"er": {"minEntityWidth": 360}}}%%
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
        string nickname "Required platform-wide player nickname"
        string avatar_key "Optional avatar"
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
        int review_duration_seconds "Review duration per category"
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
        uuid review_column_id FK "Active category from ROOM_COLUMNS"
        timestamp review_ends_at "Deadline for the active category"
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

Examples are linked to columns logically through the shared default-category key. When refining the schema, persist points per cell and the list of eligible voters so the final view can explain each result.

## Player identity and return to a room

On the first visit, a player chooses a nickname and optionally an avatar before creating or joining a room. The server stores the nickname in `PARTICIPANTS.nickname` and the selected avatar key in `PARTICIPANTS.avatar_key`. If the player skips the avatar, the value is `NULL`. Multiple players may use the same nickname and avatar.

When a profile is created, the server issues a cookie containing a random secret token. `PARTICIPANT_SESSIONS` stores the token hash, expiration time, and player reference. On a later visit, a valid session loads the existing profile.

Creating or joining a room gives the player a `ROOM_MEMBERS` membership. The room displays the nickname and avatar from the profile referenced by `ROOM_MEMBERS.participant_id`. The `UNIQUE (room_id, participant_id)` constraint permits one membership per player in each room.

When a player returns to an open room, the server first finds the membership by `(room_id, participant_id)`. If it remains active, the player resumes their place even when the room is full. Occupied places are counted from active memberships, so refreshing the page or opening another tab does not increase the player count.

While the player is in a room, the browser periodically renews the session before it expires. The server extends `PARTICIPANT_SESSIONS.expires_at` and the cookie expiration. [Session renewal and return rules](../05-sequences/15-disconnect-and-reconnect.md)

## Retention and measurement

No scheduled cleanup is enabled. Keep all records by default. The synthetic
cutoffs used in tests do not set a policy for live data.

| Records | Eligibility and dependencies |
| --- | --- |
| Active rooms, memberships, rounds and results | Always protected. Keep completed history until a retention period and a dependency order for scores, reviews, answers, memberships and parent rows are approved. |
| Participant sessions and profiles | Renewal changes the expiry. An expired session does not make a profile or its memberships disposable. No cleanup is enabled for either table. |
| Command receipts | Preserve throughout the [retry and replay window](../05-sequences/16-command-retry.md). No maximum replay age is established here. Retain indefinitely until a server-enforced limit exists. |
| Outbox | Only processed messages strictly older than an explicit UTC cutoff without a scheduled retry or invalid marker qualify. Pending, retrying and quarantined messages stay. The production cutoff is unset. |

On an isolated migrated database, record the following before and after
each fixed workload. Compare the same tables and workload sizes. Physical
allocation includes indexes and reusable pages, so a deletion need not
reduce this number.

```sql
SELECT relname, pg_total_relation_size(relid) AS allocated_bytes
FROM pg_stat_user_tables
WHERE schemaname = current_schema()
ORDER BY relname;
```

The integration test measures logical row bytes for two equal batches of
128 synthetic outbox messages and records physical growth separately.
Preview counts do not reserve rows. The batch method takes 1–500 rows per
atomic call, skipping locked rows. Reuse the cutoff on restart and preview
again after concurrent locks are released. A zero count from a single
batch does not guarantee that no locked candidates remain.

[← Documentation index](../00-index.md)
