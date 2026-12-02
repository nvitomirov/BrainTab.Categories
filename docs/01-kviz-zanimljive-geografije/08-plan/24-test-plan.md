# 24. Plan funkcionalnih i tehničkih testova

| Nivo | Slučajevi koji moraju biti pokriveni |
|---|---|
| Domen i granice | 0/5/10 poena, Unicode, rubni razmaci, različite kolone i runde, odbijeni duplikat, prazan odgovor, nedostajući primer, prihvatanje bez glasa i pri odbijanju tačno polovine glasača, odbijanje pri 2 od 2, 2 od 3 i 3 od 4 glasa, nedozvoljen sopstveni glas, glas tačno na roku, prelaz posle 15 sekundi. |
| Aplikacija i API | Dozvoljene faze i tranzicije, nevažeći parametri, puna i zatvorena soba, kod različite veličine slova, istekla sesija, samo host pokreće rundu, ponovljena komanda sa istim identitetom. |
| PostgreSQL | Kreiranje baze migracijama i nadogradnja prethodne šeme, seed, jedinstven odgovor po igraču i koloni, jedan glas po glasaču i odgovoru, atomarnost bodova i potvrde komande. |
| Konkurentnost | Dva zahteva za poslednje mesto, paralelni start, istovremeni poslednji glasovi i potvrde, dva workera finalizuju istu rundu, ponovljeno slanje posle izgubljenog HTTP odgovora. |
| Dozvole i izolacija | Čitanje i upis ograničeni na člana sobe i njegovu ulogu. Proveriti HTTP, SignalR grupe i sadržaj događaja. Obezbediti privatnost tuđih odgovora u fazi unosa i odsustvo poverljivih ključeva u frontendu. |
| React i ugovori | Validacija forme, čekanje i greška, prikaz sačuvanog odgovora, zastarela verzija, reconnect indikator, pogrešan ili zastareo odgovor API-ja, čuvanje lokalnog draft-a dok se potvrđuje upis, prikaz svih odgovora aktivne kategorije i glasanje samo za tuđe odgovore. |
| Browser E2E | Izolovane sesije kroz dve runde. Ručni kod i poziv, direktno otvaranje URL-a, refresh, back/forward, više tabova iste sesije, privremeni prekid mreže, zatvaranje host taba i povratak. |
| Pristupačnost i raspored | Tastatura, vidljiv fokus, čitač ekrana, tekstualni status, uvećan font, virtuelna tastatura, tap na dugmad. Proveriti 320/375/390/414/768/1024/1440 px. |
| Operativna otpornost | Restart API-ja ili workera, prekid Redis veze, ponovno pridruživanje SignalR grupi, snapshot iz PostgreSQL-a posle propuštenog događaja, obnavljanje podataka iz testne rezervne kopije. |

Za browser testove koristiti odvojene Playwright kontekste po igraču. Pokriti Chromium, Firefox i WebKit, uz završnu proveru na Android telefonu i iPhone-u. Jedan test sa dve serverske instance treba da postavi igrače na različite instance i proveri isporuku događaja preko Redis backplane-a.

Izdanje pada ako otkrije tuđi odgovor pre pregleda, prihvati izmenu posle roka, duplira poene, izgubi već potvrđen odgovor ili trajno blokira sobu zbog odlaska igrača.

[← Indeks dokumentacije](../00-indeks.md)
