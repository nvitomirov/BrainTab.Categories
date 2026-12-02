# 25. Smoke test na stagingu

## Priprema

Na staging adresi otvoriti dve odvojene browser sesije. Primer ispod koristi dva igrača i tri kolone da bi jedna partija proverila sva tri ishoda. Zabeležiti verziju frontenda i API-ja, kod test sobe, tip uređaja i vreme početka.

| Korak | Postupak | Očekivano |
|---|---|---|
| 1 | Ana kreira sobu i podeli link. Boris otvara link direktno u drugoj sesiji. | Stranica se učitava i posle refresh-a, lobby prikazuje dva različita igrača. |
| 2 | Ana pokrene rundu. | Oba uređaja imaju isto slovo i isti serverski rok. |
| 3 | U prvu kolonu oboje unesu isti primer na izabrano slovo. U drugu Ana unese jedinstven primer, Boris je ostavlja praznom. U treću Boris unese odgovor koji će Ana odbiti, Ana je ostavlja praznom. | Svaki igrač vidi samo svoj unos i status čuvanja. |
| 4 | Ana promeni svoj jedinstveni primer pre isteka, osveži stranicu posle potvrde čuvanja i sačeka kraj. | Nova vrednost ostaje sačuvana. Server odbija izmenu posle roka. |
| 5 | U prvoj kategoriji oboje vide oba odgovora i prihvate tuđi. U drugoj Boris preskoči glasanje. U trećoj Ana odbije Borisov odgovor u roku kao jedina igračica sa pravom glasa za taj odgovor. | Svaka kategorija se završi posle 15 sekundi. Prva nosi po 5, Anin jedinstveni odgovor bez glasa nosi 10, a odbijena i prazne ćelije dobijaju 0. Zbir je **Ana 15, Boris 5**. |
| 6 | Otvoriti detalje prazne ćelije. Zatim oboje potvrde nastavak. | Prikazan je primer ili obaveštenje da ga nema. Posle druge potvrde nastaje tačno jedna nova runda. |
| 7 | Prekinuti mrežu na jednom telefonu, vratiti vezu i osvežiti stranicu. | Isti igrač se vraća u istu rundu, sa ispravnim rokom i stanjem. |
| 8 | U posebnoj sobi sa tri igrača host napusti sobu. Ponoviti test zatvaranjem taba i istekom perioda za povratak. | Dva preostala igrača mogu da nastave, a ovlašćenje hosta preuzima predviđeni član. |

Zapisati rezultat svakog koraka, neočekivane greške u browseru i API-ju, kao i vreme prelaza faze. Ponoviti kratku proveru ulaska i preko ručnog koda. Blokirana soba, pogrešan broj poena, prerano otkriven odgovor ili greška pri otvaranju pozivnog URL-a zaustavljaju izdanje.

[← Indeks dokumentacije](../00-indeks.md)
