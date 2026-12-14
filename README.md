# Biblioteca del Circolo Aurora — Leccio

Catalogo online della biblioteca del circolo Arci Aurora: consultazione pubblica dei libri, richiesta di prestito, inserimento dei libri da parte della bibliotecaria.

Sito: `https://circolo-aurora.github.io/biblioteca/` · area riservata: `https://circolo-aurora.github.io/biblioteca/admin.html`

Repository: `Circolo-Aurora/biblioteca` · backend: web app Apps Script dell'account della sagra (URL in `API_URL` di `index.html` e `admin.html`).

---

## Architettura

```
GitHub Pages (frontend statico)  ──fetch──>  Apps Script (web app)  ──>  Google Sheet
   index.html  catalogo + richiesta              doGet / doPost              Libri, Prestiti,
   admin.html  area riservata                    MailApp                     Desideri, Log
        │
        └──fetch──> Open Library  (lookup ISBN, direttamente dal browser; Google Books e SBN passano da Apps Script)
```

- **Frontend**: HTML/CSS/JS senza framework, pubblicato con GitHub Pages dall'organizzazione `Circolo-Aurora`, repo `biblioteca`.
- **Backend**: un progetto Apps Script collegato al Google Sheet, pubblicato come web app ("esegui come: me", "accesso: chiunque"). Account proprietario: quello della Sagra di Penco.
- **Dati**: un Google Sheet, modificabile anche a mano.
- **Lookup ISBN**: tre fonti in parallelo. Open Library direttamente dal browser; il catalogo nazionale SBN (opac.sbn.it, servizio non documentato) tramite Apps Script, perché non accetta chiamate dal browser; Google Books pure tramite Apps Script (azione `gbooks`), perché senza chiave risponde quasi sempre 429 (quota anonima condivisa con tutti) e la chiave sta nella proprietà script `GOOGLE_BOOKS_KEY`. Google Books è l'unica fonte che dà la trama: senza chiave le schede restano senza. La ricerca per ISBN spesso non riporta la trama anche quando il libro si trova: lo script prova allora la scheda completa del volume e poi le altre edizioni italiane con lo stesso titolo e lo stesso autore (fino a 4 richieste per ISBN; `provaIsbn` scrive da dove è arrivata la trama). Se una fonte non risponde, il messaggio sotto il campo ISBN lo dice. Per ogni campo vale la prima fonte che lo ha (Google Books → SBN → Open Library); le copertine si provano in ordine (Google Books, Open Library, Amazon per ISBN-10) e vale la prima che si carica davvero. Amazon non è un servizio ufficiale: si spegne con `COPERTINE_AMAZON = false` in `admin.html`. Se non si trova niente, la copertina si fotografa (riquadro 2:3) o si sceglie dalla galleria e va su Drive.

## Struttura del repo

```
biblioteca/
├── index.html              catalogo pubblico (CSS e JS dentro il file)
├── admin.html              area riservata: login, scansione/ricerca ISBN, inserimento libri
├── manifest.webmanifest    app "Biblioteca" (apre il catalogo)
├── sw.js                   service worker: installabilità e apertura con poca rete
├── assets/
│   ├── logo-aurora.png
│   ├── icona-biblioteca.png
│   ├── libro-fiorito.svg   il disegno del libro ricalcato in vettoriale (per icone e materiali)
│   └── icone/              icone delle app, favicon, apple-touch-icon
├── apps-script/
│   └── Code.gs             copia versionata del codice Apps Script
└── README.md
```

- In cima allo script di `index.html` c'è `API_URL`: se è vuoto la pagina usa i libri di prova (`PROVA`) e mostra una fascia "Anteprima".
- `anteprima-biblioteca.html` è la stessa pagina con le immagini incorporate, da aprire al volo senza server. Non va nel repo.
- Il codice in `apps-script/` si incolla nell'editor Apps Script.

Stile: quello dell'identità ARCIBile su Instagram (carta beige, marrone e verde oliva; titoli in Cormorant Garamond corsivo, che richiama la scritta del marchio); testo in Atkinson Hyperlegible. Il rosso resta solo nel logo Aurora; scadenze ed errori usano un rosso mattone. Senza immagine, la copertina è disegnata con il colore dello scaffale (`COLORI_SCAFFALE`).

## Google Sheet

Una copia per titolo: la disponibilità è un campo del libro.

### `Libri`
| colonna | note |
|---|---|
| `id` | progressivo, es. `L0001` — generato dallo script |
| `isbn` | ISBN-13 normalizzato (gli ISBN-10 vengono convertiti); può essere vuoto |
| `titolo` | |
| `autori` | separati da virgola |
| `editore` | |
| `anno` | |
| `categoria` | = scaffale; valori da elenco chiuso (convalida dati, foglio `Config`) |
| `copertina` | URL dell'immagine (da Google Books / Open Library / Amazon / Drive) |
| `trama` | facoltativa |
| `stato` | `disponibile` · `prenotato` · `in prestito` |
| `data_inserimento` | |
| `collana` · `genere` · `copie` | facoltative |
| `copertina_cercata` | scritta da `cercaCopertine`: cosa ha già provato (`isbn+titolo …` / `titolo …`); svuotarla per riprovare |
| `isbn_trovato` | ISBN dell'edizione da cui viene la copertina trovata per titolo (non è l'ISBN della copia fisica) |
| `trama_cercata` | scritta da `cercaTrame`: `trovata (da dove) data` oppure `niente data`; svuotarla per riprovare. La colonna la aggiunge `cercaTrame` al primo lancio |
| `proprietario` | vuoto = libro della biblioteca; altrimenti il nome pubblico del socio che lo presta (es. `Massimo S.`, menu a tendina dal tab `Persone`) |
| `dove` | solo per i libri dei soci: `a casa` · `in biblioteca` |

Per i libri dei soci `stato` può valere anche `in pausa` (il socio per ora non lo presta) e `categoria` vale come genere.

### `Persone`
I soci che prestano i propri libri tramite la biblioteca: `nome_pubblico` · `nome` · `cognome` · `email` · `telefono` · `chiave` · `note` · `data`.
`nome_pubblico` (nome e iniziale del cognome, «Massimo S.») è l'unico dato che va sul sito e fa da identificativo: lo compone lo script e, se c'è già un socio con lo stesso, allunga il cognome quanto basta («Massimo Se.»). I contatti restano in questo tab e nell'area riservata. Se si corregge nome o cognome dall'area riservata, il nome pubblico si aggiorna anche sui libri; a mano nel foglio no.

### `Preferiti`
`chiave` · `id_libro` · `data`: i libri salvati con il cuore, legati alla chiave personale (vedi area personale).

### `Prestiti`
| colonna | note |
|---|---|
| `id_prestito` | progressivo |
| `id_libro` | |
| `titolo` | copiato per leggibilità |
| `nome` · `email` · `telefono` | del richiedente |
| `data_richiesta` | |
| `data_ritiro` | compilata a mano dalla bibliotecaria (o dalla dashboard, fase 3) |
| `data_restituzione` | |
| `stato` | `richiesto` · `in prestito` · `restituito` · `annullato` |
| `scadenza` | scritta dallo script: `data_ritiro` + 2 mesi, quando il prestito passa a "in prestito" o si cambia `data_ritiro` |
| `chiave` | chiave personale del richiedente (area personale senza login) |

### `Desideri`
`data` · `titolo` · `autore` · `nota` · `nome` · `email` (facoltativi) · `stato` (`nuovo` · `acquistato` · `scartato`)

### `Log`
`timestamp` · `azione` · `id` · `dettaglio`: una riga per ogni scrittura fatta dallo script.

### `Config`
Elenco delle categorie/scaffali (usato per la convalida e restituito al frontend per i filtri).

## API (Apps Script)

| chiamata | metodo | input | output |
|---|---|---|---|
| `?azione=catalogo` | GET | — | `{ libri: [...], categorie: [...] }` (solo campi pubblici) |
| `caricaCopertina` | POST | `password, immagine` (JPEG in base64, già ritagliato 600×900), `isbn`, `titolo` | file nella cartella Drive "Biblioteca Circolo Aurora – copertine" condiviso con chi ha il link; restituisce l'indirizzo dell'immagine |
| `?azione=isbn&isbn=…` | GET | — | ricerca nel catalogo nazionale SBN (titolo, autori, editore, anno), in cache 6 ore |
| `?azione=esito&rid=…` | GET | — | la risposta di un POST già inviato (se quella diretta si è persa) |
| `richiesta` | POST | `id_libro, nome, email, telefono` | riga in Prestiti (`P0001`…), libro → `prenotato`, mail alla bibliotecaria (rispondendo si scrive al richiedente) e conferma al richiedente; se il libro non è più disponibile `{ok:false, stato}` |
| `desiderio` | POST | `titolo, autore, nota, nome?, email?` | conferma (fase 4) |
| `login` | POST | `password` | ok / errore |
| `miei` | POST | `chiave` | prestiti e preferiti di quella chiave (con dati del libro), `nome`, `oggi` |
| `preferito` | POST | `chiave, id_libro, attivo` | aggiunge/toglie la riga in Preferiti |
| `impostazioni` | POST | `password`, facoltativi `salva` + `EMAIL_BIBLIOTECARIA, EMAIL_RISPOSTE, ORARI_RITIRO`, `prova` | legge/salva le impostazioni (proprietà dello script); con `prova` manda una mail di prova agli avvisi; restituisce anche account mittente e mail rimaste oggi |
| `nuovoPrestito` | POST | `password, id_libro, nome`, facoltativi `telefono, email, data_ritiro` (AAAA-MM-GG) | prestito fatto di persona: riga in Prestiti già `in prestito` con scadenza, libro → `in prestito`; rifiutato se il libro ha già un prestito aperto |
| `liberaLibro` | POST | `password, id_libro` | libro segnato fuori senza prestito aperto → `disponibile` |
| `aggiungiLibro` | POST | `password` + campi libro, facoltativi `proprietario` (nome pubblico di un socio) e `dove` | `id` assegnato; il controllo dei doppioni per ISBN vale tra libri dello stesso proprietario |
| `persone` | POST | `password` | i soci con contatti e numero di libri |
| `salvaPersona` | POST | `password, nome, cognome`, almeno uno tra `telefono` e `email`, `note`; con `nome_pubblico` corregge un socio esistente | `nome_pubblico` assegnato e l'elenco aggiornato |
| `spostaLibro` | POST | `password, id_libro, dove` | libro di un socio: `in biblioteca` quando lo porta, `a casa` quando lo riprende (rifiutato con un prestito aperto) |

Note tecniche:
- I POST si inviano come testo (JSON senza `Content-Type: application/json`), per evitare il preflight CORS che Apps Script non gestisce. Ogni POST ha un codice `rid`: la risposta resta in cache 6 ore e la pagina la può richiedere con `esito` (stesso schema delle prenotazioni della sagra).
- La password è salvata nelle **Proprietà dello script** (`ADMIN_PASSWORD`), mai nel repo. Con "Resta collegato" l'area riservata la ricorda nel telefono (`localStorage`), altrimenti solo finché resta aperta la scheda; "Esci" la cancella. Il modulo è fatto in modo che anche il gestore di password del browser possa salvarla.
- Il catalogo è in cache lato script (10 minuti, diviso in pezzi per il limite di 100 KB) e si svuota a ogni inserimento e a ogni modifica a mano del foglio (`onEdit`).
- Lato pagina, l'ultima copia del catalogo resta nel browser: alla riapertura i libri compaiono subito e si aggiornano quando risponde Apps Script.
- Il tab Libri si legge per nome di colonna: l'ordine delle colonne si può cambiare, i nomi no.
- Le mail partono da `MailApp` dell'account della sagra (limite account gratuito: 100 destinatari/giorno, ampiamente sufficiente).

## Frontend

### Catalogo (`index.html`)
- Intestazione con logo del circolo e "Biblioteca del Circolo Aurora".
- Ricerca libera su titolo, autori, editore, ISBN (nel browser, sui dati già caricati).
- Filtri: categoria/scaffale, solo disponibili.
- Griglia dei libri con copertina, titolo, autori, stato.
- Scheda libro: dati completi, scaffale ("Lo trovi qui: Narrativa per ragazzi"), pulsante "Richiedi in prestito" se disponibile.
- Form di richiesta: nome, email, telefono → messaggio di conferma con le indicazioni per il ritiro.
- **Area personale senza login** ("I miei libri", icona-profilo nell'intestazione, con pallino rosso se un prestito scade entro 7 giorni): alla prima richiesta di prestito (o al primo cuore) il sito crea una chiave casuale, la tiene in `localStorage` e la manda nel link della mail di conferma (`?chiave=…`), così la stessa pagina si ritrova su un altro telefono. Mostra prestiti in corso con scadenza, in attesa, già letti e i preferiti. È il seme per gamificazione e login vero quando ci sarà un database.
- **Cuore** sulla scheda del libro: salva/toglie dai preferiti; l'elenco sta nel telefono (subito) e nel tab `Preferiti` (per seguire la chiave).

### Copertine mancanti (dall'editor Apps Script)
Tre funzioni, da eseguire dall'editor (menu a tendina accanto a ▶ Esegui; il risultato nel "Registro di esecuzione" in basso):
- `cercaCopertine`: per ogni libro senza copertina prova prima l'ISBN (Google Books, Open Library, Amazon) e poi titolo + autore (Google Books a parole libere, poi Open Library). Lavora 4 minuti e mezzo, salva a blocchi e si riprogramma da sola dopo un minuto (trigger a tempo), al massimo 10 volte per lancio, poi si ferma e lo scrive nel Log: si lancia una volta e si segue nel tab `Log` (righe "copertine"). `fermaCopertine` interrompe. Segna in `copertina_cercata` cosa ha provato e non riprova. Al primo lancio chiede l'autorizzazione per i trigger.
- `riprovaCopertine`: svuota il segno dei libri ancora senza copertina (dopo aver corretto titoli/autori o messo la chiave Google). Poi di nuovo `cercaCopertine`.
- `importaCopertine`: copertine trovate a mano. Tab `Importa` con colonne `id` (o `isbn`) e `copertina`: scrive la copertina sul libro corrispondente e nel Log elenca gli id non trovati.
- `diagnosiCopertine`: non scrive niente; per i primi 12 libri senza copertina (o quelli con `?` in `copertina_cercata`) scrive nel registro cosa hanno risposto le fonti e perché ogni risultato è stato scartato.

Corrispondenza: tutte le parole significative del nostro titolo (prima di `:` o `.`) devono stare nel titolo trovato, che non deve essere troppo più lungo; il cognome del primo autore (bastano le prime 4 lettere) deve comparire tra gli autori trovati. La quota di Google Books è di 1000 richieste al giorno (si alza da Google Cloud → Quote); esaurita, la funzione riprova da sola ogni mezz'ora. Mettere `GOOGLE_BOOKS_KEY` nelle proprietà dello script (chiave API del progetto Google Cloud dell'account della sagra, API "Books").

### Trame mancanti (dall'editor Apps Script)
Per i libri già in catalogo senza trama. La fonte è Google Books (serve `GOOGLE_BOOKS_KEY`):
- `diagnosiTrame`: non scrive niente; dice quanti libri sono senza trama, ne prova 15 a caso (o quelli con `?` in `trama_cercata`) e scrive nel registro cosa troverebbe. Da eseguire prima, per capire quanto rende.
- `cercaTrame`: per ogni libro senza trama prova l'ISBN (ricerca, scheda completa del volume, altre edizioni italiane con stesso titolo e autore) e, se l'ISBN manca o Google non lo conosce, titolo + autore (senza autore, o con `AA.VV.`, non cerca: il titolo da solo aggancia libri diversi). Scrive la trama e segna `trama_cercata`. Come `cercaCopertine` lavora 4 minuti e mezzo, riparte da sola (al massimo 10 volte per lancio) e con la quota esaurita riprova dopo mezz'ora; si segue nel tab `Log` (righe "trame"). Non tocca le trame già scritte.
- `fermaTrame`: la interrompe. `riprovaTrame`: svuota il segno dei libri ancora senza trama (dopo aver corretto ISBN, titoli o autori), poi di nuovo `cercaTrame`.

Le trame segnate `altra edizione` o `per titolo` vengono da un'edizione diversa dalla copia fisica: stesso titolo e stesso autore, ma conviene darci un'occhiata (filtro sulla colonna `trama_cercata`). Ogni libro costa da 2 a 7 richieste; la quota è di 1000 al giorno.

### Area riservata (`admin.html`)
- Login con password.
- Campo ISBN unico: accetta 10 o 13 cifre, con o senza trattini/spazi; controllo della cifra di verifica.
- "Cerca" → Google Books, SBN e Open Library in parallelo → compila il form (trama e copertina vengono da Google Books).
- Il form resta sempre modificabile; senza risultati si compila a mano.
- Scelta della categoria da menu; "Salva" → `aggiungiLibro`.

## Guide

- `aiuto.html`: la guida per chi legge, con le domande frequenti. Si apre dal **?** nell'intestazione del catalogo (sul telefono il disegno del libro fiorito nell'intestazione si nasconde per fare posto ai due bottoni).
- `guide/bibliotecaria.html`: guida all'area riservata (primo accesso e Impostazioni, prestiti, nuovi libri, modifiche, desideri, mail, problemi). Link in fondo all'area riservata.
- `guide/locandina.html`: locandina A4 con il QR del sito (`guide/qr-sito.svg`) e le istruzioni per installare l'app.
- I PDF (`guide/guida-lettori.pdf`, `guide/guida-bibliotecaria.pdf`, `guide/locandina.pdf`) si ottengono stampando le pagine in PDF da Chrome (A4, con grafica di sfondo): lo stile di stampa è in `guide/guida.css`. Le schermate stanno in `assets/aiuto/` e `guide/img/` e vanno rifatte se cambia l'interfaccia.

## Collane senza ISBN stampato

`collane.json` contiene elenchi di volumi (titolo, autori, ISBN, anno) per le serie che non riportano l'ISBN sul libro, come la *Biblioteca dei ragazzi* (Poligrafici Editoriale, allegata ai quotidiani QN, 2002-2003; 42 titoli ricostruiti dai cataloghi dei librai). Nell'area riservata, "Aggiungi da una collana" mostra i titoli in ordine alfabetico con la ✓ su quelli già in catalogo: scelto il volume, la scheda si compila, si cerca una copertina e altrimenti si fotografa. Lo scaffale scelto resta impostato per il libro successivo. Per aggiungere una collana basta un nuovo oggetto nel file.

Il tab Libri ha la colonna `collana` (mostrata nella scheda del catalogo e usata dalla ricerca); `setup` la aggiunge in fondo ai fogli creati prima.

## App installabili

Il sito si installa come app dal telefono: su Android Chrome propone "Installa app" (o il pulsante in fondo alla pagina), su iPhone da Safari con Condividi → "Aggiungi alla schermata Home". L'app è una sola, **Biblioteca**.

- Le pagine HTML arrivano sempre dalla rete se c'è; immagini, icone, font e lettore di codici a barre restano salvati nel telefono.
- Se si cambiano immagini o icone, aumentare `VERSIONE` in `sw.js`.
- L'icona dell'app (la sola C rossa su carta beige). Se la si cambia, dare ai file **un nome nuovo** e aggiornare `manifest.webmanifest` e i `<link>` delle pagine: su Android Chrome confronta il manifest all'apertura dell'app (circa una volta al giorno) e sostituisce da solo l'icona sulla schermata Home, in genere entro qualche giorno; su iPhone l'icona resta quella del momento dell'installazione e cambia solo togliendo l'app dalla Home e aggiungendola di nuovo.

## Regole del prestito

- Chiunque può richiedere un prestito; nessun limite di libri.
- La richiesta si fa solo su libri `disponibili` e li porta a `prenotato`.
- Ritiro in biblioteca negli orari di apertura. Al ritiro: `stato` del prestito → `in prestito`, compilata `data_ritiro`, libro → `in prestito`.
- Durata: 2 mesi dal ritiro.
- Alla restituzione: compilata `data_restituzione`, prestito → `restituito`, libro → `disponibile`.

La bibliotecaria cambia solo la colonna `stato` del tab Prestiti: il trigger `onEdit` aggiorna lo stato del libro in Libri e compila `data_ritiro` / `data_restituzione` con la data del giorno. `richiesto` → libro prenotato; `in prestito` → in prestito; `restituito` / `annullato` → disponibile.

## Libri dei soci del circolo

I soci possono mettere a disposizione i libri di casa propria: restano loro, ma si chiedono e si ritirano tramite la biblioteca (nessuno scambio diretto, i contatti del socio non compaiono sul sito). Stesse regole degli altri: due mesi dal ritiro.

1. La bibliotecaria inserisce il libro dalla scheda Aggiungi scegliendo "Di chi è il libro" (o "+ Nuovo socio…"). Il socio resta impostato per il libro successivo.
2. Sul sito il libro ha l'etichetta "Soci", sta nello scaffale del suo genere e nello scaffale "Dai soci del circolo"; nella scheda, al posto della mappa, "Lo presta Massimo S., socio del circolo" e dove si trova.
3. Alla richiesta, la mail alla bibliotecaria riporta il socio, i suoi contatti e se il libro è a casa sua: lo avvisa lei. Quando il socio lo porta: "È arrivato" nella scheda Prestiti. Poi Consegnato / Restituito come sempre.
4. Restituito, il libro resta `in biblioteca` e disponibile: compare in "Libri dei soci in biblioteca" finché il socio non lo riprende ("Ripreso dal socio").
5. Dalla scheda Modifica: cambiare proprietario o luogo, mettere "In pausa". I dati dei soci si correggono in fondo alle Impostazioni.

Prossimi passi: mail automatica al socio con la bibliotecaria in copia; inserimento dei libri direttamente da parte dei soci, con approvazione; "i libri che presto" nell'area personale.

Dopo aver aggiornato lo script va rieseguito `setup` (crea il tab `Persone` e le colonne nuove) prima di pubblicare la nuova versione.

## Fasi

### Fase 1 — Catalogo e inserimento
- [x] Creare l'organizzazione GitHub `Circolo-Aurora` e il repo `biblioteca`, attivare Pages
- [x] Creare il Google Sheet con i fogli e le intestazioni sopra
- [x] Apps Script: `setup`, `catalogo`, `login`, `aggiungiLibro`, `Log`
- [x] `index.html`: catalogo, ricerca, filtri, scheda libro con scaffale, form richiesta (in anteprima)
- [x] `admin.html`: login, lookup ISBN (Google Books + Open Library in parallelo), inserimento, avviso doppioni
- [ ] Inserire i primi libri (l'export di My Library ha 4 titoli: si ricaricano dall'area riservata)

### Fase 2 — Richiesta di prestito
- [x] Form nella scheda libro
- [x] Endpoint `richiesta` + mail alla bibliotecaria e conferma al richiedente
- [x] Allineamento automatico libro ↔ prestito quando si cambia lo stato nel foglio
- [x] Scansione del codice a barre nell'area riservata (BarcodeDetector del browser, altrimenti `barcode-detector@3.2.0` da jsDelivr)

### Area riservata (admin.html) — stato attuale
- [x] Scheda **Prestiti**: da preparare / in prestito (con ritardi in evidenza) / chiusi di recente; bottoni Consegnato, Restituito, Annulla, Riapri (`prestiti`, `cambiaPrestito`); **Registra un prestito** per i libri consegnati di persona (`nuovoPrestito`); elenco "Senza prestito registrato" dei libri segnati fuori senza un prestito aperto (`liberaLibro`)
- [x] Scheda **Aggiungi**: ISBN, scansione, collana, foto
- [x] Scheda **Modifica**: ricerca nel catalogo, stessa scheda del libro con ISBN modificabile e stato in sola lettura (lo decidono i prestiti), Rimuovi (la riga passa nel tab `Rimossi`) (`modificaLibro`)
- [x] Scheda **Desideri**: suggerimenti dal sito con Acquistato / Scarta (`desideri`, `cambiaDesiderio`)
- [x] Scheda **Impostazioni** (ingranaggio): chi riceve gli avvisi (uno o più indirizzi), a chi rispondono i lettori, orari di ritiro (nella mail di conferma e nella scheda del libro sul sito); mail di prova (`impostazioni`)
- [x] Sito: "Suggerisci un libro" in fondo alla pagina e nei risultati vuoti (`desiderio`, mail alla bibliotecaria)

### Fase 3 — Gestione prestiti
- [ ] Trigger giornaliero: reminder 7 giorni prima della scadenza e alla scadenza
- [ ] (eventuale) mini dashboard nell'area riservata: richieste aperte, prestiti in corso, scaduti

### Fase 4 — Scaffali e desideri
- [ ] Immagine/pianta degli scaffali con lo scaffale del libro evidenziato
- [ ] Form "Suggerisci un libro" → foglio `Desideri`

## Da definire

- Elenco definitivo delle categorie/scaffali
- Logo del circolo (file vettoriale se disponibile)

## Setup

1. Creare il Google Sheet dall'account della sagra; Estensioni → Apps Script → incollare `apps-script/Code.gs`.
2. Eseguire `setup` dall'editor: crea i tab, i menu a tendina e la formula della scadenza.
3. Impostazioni progetto → Proprietà script: `ADMIN_PASSWORD` e `GOOGLE_BOOKS_KEY` (chiave API di Google Cloud con la sola "Books API" abilitata: senza, niente trame né copertine da Google Books; `provaIsbn` dice se c'è e se funziona). Controllo: eseguire `prova`. Mail degli avvisi, indirizzo per le risposte e orari di ritiro (`EMAIL_BIBLIOTECARIA`, `EMAIL_RISPOSTE`, `ORARI_RITIRO`) si impostano poi dall'area riservata, scheda Impostazioni.
4. Distribuisci → Applicazione web → esegui come: me, accesso: chiunque. Copiare l'URL.
5. Incollare l'URL in `API_URL` di `index.html` e `admin.html`, fare push su `main`.
6. GitHub → Settings → Pages → deploy da `main`, cartella root.

A ogni modifica dello script: nuovo deployment sulla **stessa** versione di deployment (Gestisci deployment → modifica), così l'URL non cambia.
