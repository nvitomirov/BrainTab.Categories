# Kviz zanimljive geografije — dizajn MVP-a

## Namena

Ovo je mobilna igra za 2 ili više igrača koji igraju istu rundu na svojim telefonima. Sistem bira jedno nasumično slovo, igrači u ograničenom vremenu popunjavaju kolone, a zatim jedni drugima odobravaju odgovore. Cilj prve verzije je brza, jednostavna i društvena igra bez registracije, u kojoj ljudi mogu lako da kreiraju sobu i pozovu prijatelje.

## Ciljevi

- Igrač može anonimno da kreira sobu, podesi broj igrača, trajanje runde i kolone.
- Igrač može da se pridruži sobi preko invitation linka ili kratkog koda.
- Default kolone su: Grad, Država, Planina, Životinja, Biljka, Predmet i Ime.
- Host može da doda proizvoljne custom kolone.
- Server bira slovo, vodi stanje igre i zaustavlja rundu kada tajmer istekne.
- Svaki igrač odgovore unosi na svom telefonu; drugi igrači ih pregledaju i prihvataju ili odbijaju.
- Validan jedinstven odgovor dobija 10 poena; validan odgovor koji je naveo još neko dobija 5 poena.
- Posle rezultata svi igrači potvrđuju da žele dalje; nova runda počinje tek kada svi potvrde.
- Kada su svi odgovori pregledani i ocenjeni, sistem računa zbir poena za svakog korisnika i prikazuje ih u listi i proglašava pobednika.
- Za default kolone postoji baza primera po slovima. Primer se prikazuje kada je ćelija prazna, bez automatskog odlučivanja o validnosti.

## Nije cilj prve faze

- Nema naloga, lozinki, javnih profila, prijatelja ni trajne statistike.
- Server u prvoj fazi ne odlučuje da li je odgovor tačan.
- Custom kolone ne moraju imati validator niti bazu primera.
- LLM provera odgovora nije deo MVP-a; planirana je za sledeću fazu.
- Nema javnog matchmakinga; igrači ulaze samo preko poziva ili koda sobe.

## Kriterijumi neuspeha

- Igrač može da promeni odgovor nakon isteka vremena ili nakon što je pregled odgovora počeo.
- Jedan igrač može da vidi tuđe odgovore pre isteka runde.
- Različiti telefoni vide različito slovo, tajmer ili stanje runde.
- Nejasno je zašto je odgovor dobio 0, 5 ili 10 poena.
- Igra može da ostane zauvek blokirana zato što je igrač izgubio vezu.

## Ograničenja i odluke

- Klijent: React Native + Expo, jedan kod za Android i iPhone.
- Backend: Supabase Postgres, Realtime i server-side funkcije za tranzicije igre.
- Anonimni igrač bira nadimak i opcioni avatar pre kreiranja sobe ili pridruživanja. Isti profil važi u svim sobama. Token sesije omogućava povratak iz istog pregledača.
- Sva pravila runde i obračun rezultata moraju se izvršavati na serveru; klijent samo prikazuje stanje i šalje namere igrača.
- Tajmer se računa prema server timestamps, a ne prema lokalnom satu telefona.
- Default baza primera je pomoćni sadržaj, ne autoritet za ocenjivanje. Ako nema primera za kombinaciju kolone i slova, UI prikazuje da predlog nije pronađen.
- Predlog za praznu ćeliju ne donosi poene i ne utiče na odluke igrača o tuđim odgovorima.
- Popunjen odgovor je podrazumevano prihvaćen. Odgovor je odbijen ako više od polovine ostalih igrača sa pravom glasa glasa za odbijanje u roku za pregled.

## Razmotreni pristupi

### React Native + Expo + Supabase — izabrano

Jedan mobilni klijent pokriva Android i iPhone, dok Supabase obezbeđuje bazu, real-time događaje i server-side kontrolu igre. Ovo je najbolji balans između brzog MVP-a, pouzdanog sinhronog multiplayera i mogućnosti da se kasnije doda LLM validacija.

### Flutter + Firebase

Tehnički je jednako sposoban, ali uvodi Dart i veću vezanost za Firebase ekosistem. Nema prednost koja bi za ovu igru opravdala promenu izbora.

### PWA + Capacitor

Najbrže bi došlo do prototipa, ali tajmeri, prekidi aplikacije, real-time stanje i app-store ponašanje stvaraju više rizika za igru koja zavisi od sinhronizacije. Može ostati opcija za kasniji web klijent.

## Tokovi igre

### Kreiranje sobe

Igrač sa izabranim profilom kreira sobu i bira broj igrača, trajanje runde i kolone. Default kolone su unapred označene. Custom kolona se dodaje samo kao naziv, bez obaveznog tipa ili server validatora. Sistem kreira sobu i invitation link/kod.

### Čekanje igrača

Igrači ulaze preko poziva sa svojim profilom. Pri prvoj poseti biraju nadimak i opcioni avatar, a zatim nastavljaju ulazak u pozvanu sobu. Lobby prikazuje zauzeta mesta i ko je spreman. Host pokreće igru kada je dostignut podešeni broj igrača ili kada ručno odluči da počne, u skladu sa izabranom konfiguracijom.

### Runda

Server atomarno kreira round zapis, bira slovo iz dozvoljenog skupa i postavlja `startedAt` i `endsAt`. Svi klijenti dobijaju isti snapshot. Odgovori se čuvaju po igraču i koloni, a mogu se menjati do isteka runde. Po isteku server prelazi u fazu pregleda i više ne prihvata izmene odgovora.

### Pregled odgovora

Pregled ide kategoriju po kategoriju. Svi igrači istovremeno vide odgovore svih učesnika u aktivnoj kategoriji. Svaki igrač ima 15 sekundi da za svaki tuđi popunjeni odgovor izabere Prihvati ili Odbij. Za odbijanje je potrebna stroga većina među svim ostalim igračima sa zamrznutog spiska glasača za rundu. Sa tri igrača potrebna su 2 od 2 glasa za odbijanje, sa četiri 2 od 3, a sa pet 3 od 4. Nerešen ishod ili izostanak većine ostavlja popunjen odgovor prihvaćenim. Po isteku roka server automatski prelazi na sledeću kategoriju ili na rezultate.

### Rezultati

Rezultati se prikazuju kolonu po kolonu: slovo, svaki odgovor, status validnosti, glasovi, poeni i predlog za prazne ćelije. Za validne odgovore server grupiše normalizovani tekst: grupa od jednog igrača dobija 10 poena, grupa od dva ili više igrača dobija 5 poena po igraču. Prazni, odbijeni i nevažeći odgovori dobijaju 0.

### Nastavak

Rezultatski ekran prikazuje akciju „Igramo dalje“. Svaki igrač mora potvrditi. Kada poslednji igrač potvrdi, server kreira novu rundu sa novim slovom i istim podešavanjima kolona i vremena. Ako neko napusti sobu, soba koristi jasno definisanu politiku hosta/timeouta u implementacionom planu; ne sme se oslanjati na lokalnu procenu klijenta.

## Normalizacija odgovora

Za poređenje duplikata server koristi trimovanje razmaka, case-folding i jedinstvenu Unicode normalizaciju. Prva faza ne pokušava da rešava sinonime, prevode ili pravopisne varijante; oni se tretiraju kao različiti odgovori dok ih igrači ne prihvate kao validne. Pravila prikaza mogu sačuvati originalni unos igrača.

## Baza primera

Baza je organizovana po `columnKey` i početnom slovu, sa jednim ili više verifikovanih primera. Default sadržaj pokriva Grad, Država, Planina, Životinja, Biljka, Predmet i Ime. Predlog se bira deterministički ili nasumično iz dostupnih primera nakon završetka runde. Custom kolone za sada nemaju automatske predloge.

## Kasnija faza: LLM provera

LLM se dodaje kao zaseban server-side validator iza stabilnog interfejsa, bez menjanja toka sobe i runde. Validator vraća najmanje `valid`, `invalid` ili `uncertain`, uz kratko objašnjenje i izvor/napomenu kada je moguće. Uvođenje LLM-a ne sme retroaktivno menjati zaključene rezultate bez jasne verzije pravila.

## Otvoreno za implementacioni plan

- precizne granice broja igrača, trajanja runde i trajanja pregleda;
- politika kada host ili igrač napusti sobu;
- format invitation linka i ponašanje pri ponovnom otvaranju linka;
- Supabase šema, RLS pravila i server funkcije za tranzicije;
- sadržaj i način inicijalnog unosa baze primera;
- testiranje real-time sinhronizacije na više klijenata.
