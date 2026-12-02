# 21. Pravila i obim MVP-a

Pri prvom dolasku igrač bira nadimak i opcioni avatar. Sa tim profilom može da kreira sobu ili da joj se pridruži preko pozivnog URL-a ili kratkog koda. Host bira kolone i vreme. React prikazuje stanje igre koje održava ASP.NET Core.

## Tok partije

1. Host kreira sobu. Podrazumevane kolone su Grad, Država, Planina, Životinja, Biljka, Predmet i Ime. Host može da promeni izbor i doda svoju kolonu.
2. Svaki igrač koristi svoju anonimnu sesiju i pri ulasku dobija članstvo u sobi. Host pokreće rundu kada ima dovoljno igrača.
3. Server bira slovo i rok. Svaki učesnik vidi svoje odgovore i potvrdu da su sačuvani. Po isteku roka server odbija izmene, čak i ako ekran još pokazuje fazu unosa.
4. Spisak glasača za rundu se zamrzava. Kategorije se pregledaju redom. U aktivnoj kategoriji svi igrači istovremeno vide odgovore svih učesnika i imaju 15 sekundi da prihvate ili odbiju svaki tuđi popunjeni odgovor. Odgovor dobija nula poena ako ga u roku odbije više od polovine igrača sa pravom glasa za taj odgovor. Za određivanje praga računaju se svi glasači osim autora, uključujući one koji preskoče glasanje. U svim ostalim slučajevima popunjen odgovor ostaje prihvaćen. Na isteku roka server prelazi na sledeću kategoriju ili na rezultate ako je pregled završio.
5. Server grupiše samo prihvaćene odgovore u istoj koloni i rundi. Poredi ih nakon uklanjanja rubnih razmaka, Unicode normalizacije i ujednačavanja velikih i malih slova. Originalni unos ostaje vidljiv.
6. Prazna ćelija i nevažeći odgovor dobijaju 0. Prihvaćen duplikat dobija 5 po igraču, a jedinstven odgovor 10. Rezultati prikazuju svaku ćeliju, glasove, razlog, zbir i najbolje plasirane.
7. Primer za praznu ćeliju dolazi iz skupa primera za kategoriju i slovo. Ako primer izostane, UI to kaže. Posle potvrda aktivnih igrača počinje nova runda.

## Predlozi za pilot

| Postavka | Predlog iz plana |
|---|---|
| Kapacitet | 2–8 igrača, podrazumevano 4 |
| Unos | Podrazumevano 90 sekundi, podesivo od 30 sekundi do 5 minuta |
| Pregled | 15 sekundi po kategoriji |
| Pismo | Srpska latinica sa dijakriticima i posebnim slovima Lj, Nj i Dž |
| Ulaz | Kratak kod nezavisan od veličine slova i pozivna ruta sa kodom |
| Povratak | Ista važeća sesija vraća igrača na svoje mesto |
| Odlazak hosta | Ulogu preuzima najranije pristigli aktivni igrač |
| Gubitak veze | Period za povratak pre označavanja odlaska. Napuštena soba se zatvara po isteku roka. |

Pre implementacije potvrditi trajanje perioda za povratak, ponašanje sa jednim preostalim igračem, ograničenja dužine unosa i broj dodatnih kolona. Nalozi, javni matchmaking, istorijska statistika i LLM provera ostavljeni su za kasnije faze.

[← Indeks dokumentacije](../00-indeks.md)
