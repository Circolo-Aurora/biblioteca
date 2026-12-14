/**
 * Biblioteca del Circolo ARCI Aurora (Leccio) — backend del catalogo
 * ===================================================================
 * Fase 1: catalogo pubblico, login dell'area riservata, inserimento libri.
 * Fase 2: richieste di prestito dal sito, con mail alla bibliotecaria e conferma a chi chiede.
 *
 * Ricerca ISBN: il sito interroga Open Library; il catalogo nazionale SBN (azione "isbn") e Google Books (azione "gbooks")
 * passano da qui. Google Books vuole la proprietà script GOOGLE_BOOKS_KEY: senza chiave risponde quasi sempre 429
 * (quota anonima, condivisa con tutti ed esaurita) e le schede restano senza trama.
 *
 * Foto delle copertine: l'area riservata le carica qui (azione "caricaCopertina"); finiscono nella cartella Drive
 * "Biblioteca Circolo Aurora – copertine", visibili a chi ha il link, e nel catalogo va il loro indirizzo.
 *
 * DOPO AVER INCOLLATO UNA VERSIONE NUOVA: esegui una volta "provaMail", "provaIsbn" e "provaDrive" dall'editor e
 * concedi i permessi (email, siti esterni, Drive), poi pubblica la nuova versione (vedi sotto).
 *
 * GESTIONE DEI PRESTITI NEL FOGLIO (tab Prestiti, colonna "stato"):
 *   richiesto   → la riga la crea il sito; il libro risulta "prenotato"
 *   in prestito → quando lo consegni; data_ritiro e scadenza (+2 mesi) si compilano da sole
 *   restituito  → quando torna; data_restituzione automatica, il libro torna "disponibile"
 *   annullato   → se non viene ritirato; il libro torna "disponibile"
 * Lo stato del libro nel tab Libri si aggiorna da solo quando cambi questa colonna.
 *
 * INSTALLAZIONE (una volta sola, dall'account della sagra)
 * 1. Crea un foglio Google vuoto, es. "Biblioteca Circolo Aurora".
 * 2. Estensioni → Apps Script. Cancella il contenuto, incolla questo file, salva.
 * 3. In alto scegli la funzione "setup" e premi ▶ Esegui. Concedi i permessi
 *    (Avanzate → Vai a … → Consenti). Il foglio si riempie con i tab:
 *      Libri     → il catalogo (si può correggere anche a mano)
 *      Prestiti  → richieste e prestiti (dalla fase 2)
 *      Desideri  → libri suggeriti dal sito (fase 4)
 *      Persone   → i soci che mettono a disposizione i propri libri (contatti: non vanno mai sul sito)
 *      Log       → ogni scrittura fatta dallo script
 *      Config    → elenco delle categorie/scaffali (menu a tendina nel tab Libri e filtri del sito)
 * 4. Impostazioni progetto (⚙) → Proprietà script → aggiungi:
 *      ADMIN_PASSWORD        password dell'area riservata
 *      EMAIL_BIBLIOTECARIA   chi riceve gli avvisi (richieste, suggerimenti): uno o più indirizzi separati da virgola
 *    Le impostazioni delle mail (avvisi, risposte, orari di ritiro) si cambiano poi dall'area riservata, scheda Impostazioni.
 * 5. Distribuisci → Nuova distribuzione → tipo "Applicazione web":
 *      Esegui come: Me · Chi ha accesso: Chiunque
 *    Copia l'URL (finisce con /exec) in API_URL di index.html e admin.html.
 *
 * SE MODIFICHI QUESTO CODICE: Distribuisci → Gestisci distribuzioni → ✎ → Versione: Nuova → Distribuisci.
 * Così l'URL resta lo stesso e il sito usa la versione nuova.
 *
 * LIBRI DEI SOCI: un libro con la colonna "proprietario" compilata (es. "Massimo S.", dal tab Persone) è di un socio
 * che lo presta tramite la biblioteca. "dove" dice dove si trova: "a casa" (del socio) o "in biblioteca".
 * Lo stato "in pausa" lo toglie per un po' dal prestito. I prestiti funzionano come per gli altri libri.
 *
 * MODIFICHE A MANO: nel tab Libri si possono correggere i dati e cambiare lo stato.
 * Le colonne si leggono per nome, quindi l'ordine non conta, ma le intestazioni non vanno rinominate.
 * Il sito vede le modifiche subito (la cache si svuota a ogni modifica del foglio).
 */

// ---- Impostazioni ----------------------------------------------------------------

const FUSO = "Europe/Rome";
const MESI_PRESTITO = 2;
const DURATA_CACHE = 600;   // secondi di validità del catalogo in cache
const NOME_MITTENTE = "Biblioteca del Circolo ARCI Aurora";   // nome che compare nelle mail
const URL_SITO = "https://circolo-aurora.github.io/biblioteca/";

const TAB = {
  Libri:    ["id", "isbn", "titolo", "autori", "editore", "anno", "categoria", "copertina", "trama", "stato", "data_inserimento", "collana", "genere", "copie", "copertina_cercata", "isbn_trovato", "proprietario", "dove", "trama_cercata"],
  Prestiti: ["id_prestito", "id_libro", "titolo", "nome", "email", "telefono", "data_richiesta", "data_ritiro", "data_restituzione", "stato", "scadenza", "chiave"],
  Desideri: ["id_desiderio", "data", "titolo", "autore", "nota", "nome", "email", "stato"],
  Preferiti: ["chiave", "id_libro", "data"],
  Persone:  ["nome_pubblico", "nome", "cognome", "email", "telefono", "chiave", "note", "data"],
  Rimossi:  ["id", "isbn", "titolo", "autori", "editore", "anno", "categoria", "copertina", "trama", "stato", "data_inserimento", "collana", "genere", "copie", "data_rimozione", "motivo", "proprietario", "dove"],
  Log:      ["timestamp", "azione", "id", "dettaglio"],
  Config:   ["categoria"]
};

// Provvisorie: si cambiano nel tab Config, non qui.
const CATEGORIE_INIZIALI = [
  "Albi illustrati", "Narrativa ragazzi", "Fantasy e avventura", "Fumetti e graphic novel",
  "Gialli e mistero", "Divulgazione", "Classici", "Narrativa adulti"
];

const STATI_LIBRO     = ["disponibile", "prenotato", "in prestito", "in pausa"];
const LUOGHI          = ["a casa", "in biblioteca"];   // dove si trova il libro di un socio
const STATI_PRESTITO  = ["richiesto", "in prestito", "restituito", "annullato"];
const STATI_DESIDERIO = ["nuovo", "acquistato", "scartato"];

// Campi del tab Libri che il sito pubblico riceve
const CAMPI_PUBBLICI = ["id", "isbn", "titolo", "autori", "editore", "anno", "categoria", "copertina", "trama", "stato", "data_inserimento", "collana", "genere", "proprietario", "dove"];

// ---- Endpoint ----------------------------------------------------------------------

function doGet(e) {
  try {
    const p = (e && e.parameter) || {};
    if (p.azione === "catalogo") {
      let json = cacheLeggi_("catalogo");
      if (!json) {
        json = JSON.stringify(catalogo_());
        cacheScrivi_("catalogo", json, DURATA_CACHE);
      }
      return json_('{"ok":true,' + json.slice(1));
    }
    if (p.azione === "isbn") return risposta_(cercaSbn_(p.isbn));
    if (p.azione === "gbooks") return risposta_(cercaGoogleBooks_(p.isbn));
    if (p.azione === "esito") {
      // la pagina chiede la risposta di un invio (codice rid) quando quella diretta non le è arrivata
      const r = p.rid ? CacheService.getScriptCache().get("esito_" + String(p.rid).slice(0, 40)) : null;
      return risposta_({ ok: true, risposta: r ? JSON.parse(r) : null });
    }
    return risposta_({ ok: true, info: "Biblioteca del Circolo ARCI Aurora" });
  } catch (err) {
    return risposta_({ ok: false, errore: String(err.message || err) });
  }
}

// Il sito invia JSON come text/plain (evita il preflight CORS), con un campo "azione".
function doPost(e) {
  let d = {};
  try { d = JSON.parse(e.postData.contents); } catch (err) {}
  const rid = String(d.rid || "").slice(0, 40);
  // stesso invio già registrato (es. doppio tocco): si restituisce la stessa risposta senza riscrivere
  const gia = rid ? CacheService.getScriptCache().get("esito_" + rid) : null;
  if (gia) return json_(gia);
  let out;
  try {
    switch (d.azione) {
      case "login":         out = login_(d); break;
      case "aggiungiLibro": out = aggiungiLibro_(d); break;
      case "richiesta":     out = richiesta_(d); break;
      case "miei":          out = miei_(d); break;
      case "preferito":     out = preferito_(d); break;
      case "caricaCopertina": out = caricaCopertina_(d); break;
      case "prestiti":      out = prestiti_(d); break;
      case "cambiaPrestito": out = cambiaPrestito_(d); break;
      case "nuovoPrestito": out = nuovoPrestito_(d); break;
      case "liberaLibro":   out = liberaLibro_(d); break;
      case "modificaLibro": out = modificaLibro_(d); break;
      case "desiderio":     out = desiderio_(d); break;
      case "desideri":      out = desideri_(d); break;
      case "cambiaDesiderio": out = cambiaDesiderio_(d); break;
      case "impostazioni":  out = impostazioni_(d); break;
      case "persone":       out = persone_(d); break;
      case "salvaPersona":  out = salvaPersona_(d); break;
      case "spostaLibro":   out = spostaLibro_(d); break;
      default: throw new Error("Azione non riconosciuta.");
    }
  } catch (err) {
    out = { ok: false, errore: String(err.message || err) };
  }
  const testo = JSON.stringify(out);
  if (rid) { try { CacheService.getScriptCache().put("esito_" + rid, testo, 21600); } catch (err) {} }
  return json_(testo);
}

// Trigger semplice, a ogni modifica fatta a mano nel foglio:
// - svuota la cache del catalogo (il sito vede subito le correzioni);
// - se cambia lo stato di un prestito, aggiorna lo stato del libro e le date.
function onEdit(e) {
  try { cacheSvuota_("catalogo"); } catch (err) {}
  try {
    if (e && e.range && e.range.getSheet().getName() === "Prestiti") allineaPrestiti_(e.range);
  } catch (err) { console.error("onEdit: " + err); }
}

// ---- Azioni --------------------------------------------------------------------------

function catalogo_() {
  const libri = leggiTab_("Libri")
    .filter(r => String(r.titolo || "").trim())
    .map(r => {
      const o = {};
      CAMPI_PUBBLICI.forEach(k => { const v = formatta_(r[k]); if (v !== "") o[k] = v; });
      if (!o.stato) o.stato = "disponibile";
      if (o.proprietario) o.dove = o.dove || "a casa"; else delete o.dove;
      return o;
    });
  return { libri: libri, categorie: categorie_(), mappa: mappa_(), orari: impostazione_("ORARI_RITIRO") };
}

function login_(d) {
  verificaPassword_(d.password);
  return { ok: true, categorie: categorie_(), persone: elencoPersone_() };
}

function aggiungiLibro_(d) {
  verificaPassword_(d.password);
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error("Il foglio è occupato: riprova tra qualche secondo.");
  try {
    const titolo = pulisci_(d.titolo, 300);
    if (!titolo) throw new Error("Manca il titolo.");

    const isbn = d.isbn ? normalizzaIsbn_(d.isbn) : "";
    if (d.isbn && !isbn) throw new Error("ISBN non valido: controlla le cifre.");

    const categoria = pulisci_(d.categoria, 100);
    const categorie = categorie_();
    if (categorie.length && categorie.indexOf(categoria) < 0) throw new Error("Scegli una categoria dall'elenco.");

    // libro di un socio: il proprietario è il nome pubblico di una riga del tab Persone
    const proprietario = pulisci_(d.proprietario, 80);
    if (proprietario && !trovaPersona_(proprietario)) throw new Error("Socio non trovato: sceglilo dall'elenco o aggiungilo.");
    const dove = proprietario ? (LUOGHI.indexOf(String(d.dove)) >= 0 ? String(d.dove) : "a casa") : "";

    const libri = leggiTab_("Libri");
    if (isbn && !d.forza) {
      // doppione solo tra libri dello stesso proprietario: un socio può avere un titolo che la biblioteca ha già
      const doppio = libri.find(r => String(r.isbn) === isbn && String(r.proprietario || "").trim() === proprietario);
      if (doppio) return { ok: false, duplicato: true, id: doppio.id, errore: "«" + doppio.titolo + "» è già in catalogo (" + doppio.id + ")." };
    }

    const id = prossimoId_(libri);
    scriviRiga_("Libri", {
      id: id,
      isbn: isbn,
      titolo: titolo,
      autori: pulisci_(d.autori, 300),
      editore: pulisci_(d.editore, 150),
      anno: pulisci_(d.anno, 10),
      categoria: categoria,
      copertina: /^https:\/\//.test(String(d.copertina || "")) ? pulisci_(d.copertina, 500) : "",
      trama: pulisci_(d.trama, 3000),
      stato: "disponibile",
      data_inserimento: new Date(),
      collana: pulisci_(d.collana, 150),
      proprietario: proprietario,
      dove: dove
    });
    log_("aggiungiLibro", id, titolo + (proprietario ? " — di " + proprietario : ""));
    cacheSvuota_("catalogo");
    return { ok: true, id: id };
  } finally {
    lock.releaseLock();
  }
}

// Richiesta di prestito dal sito: riga nel tab Prestiti, libro "prenotato", mail a bibliotecaria e richiedente.
function richiesta_(d) {
  const nome = pulisci_(d.nome, 120), email = pulisci_(d.email, 200), telefono = pulisci_(d.telefono, 40);
  if (!nome || !email || !telefono) throw new Error("Compila nome, email e telefono.");
  // chiave personale: generata dal sito alla prima richiesta e conservata nel telefono; identifica "i miei libri"
  const chiave = /^[a-z0-9]{16,64}$/.test(String(d.chiave || "")) ? String(d.chiave) : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("L'indirizzo email non sembra giusto: controllalo.");

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error("Troppe richieste in questo momento: riprova tra qualche secondo.");
  let libro, id;
  try {
    libro = leggiTab_("Libri").find(r => String(r.id) === String(d.id_libro || ""));
    if (!libro) throw new Error("Libro non trovato nel catalogo: ricarica la pagina.");
    const stato = String(libro.stato || "disponibile").trim();
    if (stato !== "disponibile") {
      return { ok: false, stato: stato, errore: stato === "prenotato"
        ? "Qualcuno l'ha appena chiesto in prestito: torna a controllare tra qualche settimana."
        : stato === "in pausa" ? "In questo momento non è disponibile per il prestito: torna a controllare più avanti."
        : "Ora è in prestito: torna a controllare più avanti." };
    }
    id = prossimoIdPrestito_();
    scriviRiga_("Prestiti", {
      id_prestito: id, id_libro: libro.id, titolo: libro.titolo,
      nome: nome, email: email, telefono: telefono,
      data_richiesta: new Date(), stato: "richiesto", chiave: chiave
    });
    impostaStatoLibro_(libro.id, "prenotato");
    SpreadsheetApp.flush();
    log_("richiesta", id, libro.id + " «" + libro.titolo + "» — " + nome);
    cacheSvuota_("catalogo");
  } finally {
    lock.releaseLock();
  }

  // da qui la richiesta è registrata: un problema con le mail non la fa risultare fallita
  let mail = true;
  try { mailRichiedente_(libro, nome, email, chiave); } catch (err) { mail = false; console.error("Conferma non inviata: " + err); }
  try { mailBibliotecaria_(libro, id, nome, email, telefono); } catch (err) { console.error("Avviso non inviato: " + err); }
  return { ok: true, id: id, mail: mail };
}

function mailRichiedente_(libro, nome, email, chiave) {
  const risposte = indirizzoRisposte_();
  const opzioni = {
    to: email,
    name: NOME_MITTENTE,
    subject: "Richiesta di prestito: " + libro.titolo,
    body: [
      "Ciao " + nome + ",",
      "",
      "abbiamo ricevuto la tua richiesta di prestito per:",
      "«" + libro.titolo + "»" + (libro.autori ? " di " + libro.autori : ""),
      "",
      (libro.proprietario ? "È un libro di un socio del circolo (" + libro.proprietario + "), che lo presta tramite la biblioteca" +
        (String(libro.dove || "").trim() === "in biblioteca" ? "." : ": deve prima portarlo in biblioteca, quindi può volerci qualche giorno in più.") + "\n" : "") +
      "Quando il libro è pronto ti contattiamo: lo ritiri nella biblioteca del Circolo " + testoOrari_() + " e lo puoi tenere fino a due mesi.",
      "",
      "Se hai cambiato idea, rispondi a questa mail.",
      "",
      "I tuoi libri, le scadenze e la tua storia di lettura sono qui (il link vale anche su un altro telefono):",
      URL_SITO + (chiave ? "?chiave=" + chiave : ""),
      "",
      NOME_MITTENTE + " — Leccio",
      URL_SITO
    ].join("\n")
  };
  if (risposte) opzioni.replyTo = risposte;
  MailApp.sendEmail(opzioni);
}

function mailBibliotecaria_(libro, id, nome, email, telefono) {
  const a = impostazione_("EMAIL_BIBLIOTECARIA");
  if (!a) return;
  MailApp.sendEmail({
    to: a,
    name: NOME_MITTENTE,
    replyTo: email,
    subject: "Nuova richiesta di prestito: " + libro.titolo,
    body: [
      "Nuova richiesta di prestito (" + id + ")",
      "",
      "Libro: «" + libro.titolo + "»" + (libro.autori ? " di " + libro.autori : "") + " (" + libro.id + ")",
      dettaglioLuogo_(libro),
      "",
      "Chi lo chiede: " + nome,
      "Email: " + email + "   (rispondendo a questa mail scrivi direttamente a questa persona)",
      "Telefono: " + telefono,
      "",
      "Sul sito il libro ora risulta \"prenotato\". Nel tab Prestiti del foglio, colonna stato:",
      "- \"in prestito\" quando lo consegni (data di ritiro e scadenza si compilano da sole);",
      "- \"restituito\" quando torna; \"annullato\" se non viene ritirato.",
      "",
      "Foglio: " + SpreadsheetApp.getActiveSpreadsheet().getUrl()
    ].join("\n")
  });
}

// Per la mail alla bibliotecaria: lo scaffale, oppure (libro di un socio) di chi è, dove si trova e come contattarlo.
function dettaglioLuogo_(libro) {
  const prop = String(libro.proprietario || "").trim();
  if (!prop) return "Scaffale: " + (libro.categoria || "—");
  const p = trovaPersona_(prop);
  const chi = p ? [formatta_(p.nome) + " " + formatta_(p.cognome), formatta_(p.telefono), formatta_(p.email)].filter(String).join(" · ") : prop;
  return "LIBRO DI UN SOCIO: " + prop + (p ? " (" + chi + ")" : "") + "\n" +
    (String(libro.dove || "").trim() === "in biblioteca"
      ? "Il libro è già in biblioteca."
      : "Il libro è a casa del socio: va avvisato perché lo porti in biblioteca.");
}

// Chiamata da onEdit: per ogni riga modificata del tab Prestiti allinea libro e date allo stato del prestito.
function allineaPrestiti_(range) {
  const sh = range.getSheet();
  const testa = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(h => String(h).trim());
  const c = n => testa.indexOf(n) + 1;
  const cStato = c("stato"), cRitiro = c("data_ritiro"), cScad = c("scadenza");
  const tocca = col => col && range.getColumn() <= col && range.getLastColumn() >= col;
  // cambiata a mano la data di ritiro: ricalcola la scadenza
  if (tocca(cRitiro) && cScad) {
    for (let r = Math.max(2, range.getRow()); r <= range.getLastRow(); r++) {
      const d = sh.getRange(r, cRitiro).getValue();
      sh.getRange(r, cScad).setValue(d instanceof Date ? scadenza_(d) : "");
    }
  }
  if (!tocca(cStato)) return;   // colonna stato non toccata
  for (let r = Math.max(2, range.getRow()); r <= range.getLastRow(); r++) applicaStatoPrestito_(sh, r, String(sh.getRange(r, cStato).getValue()).trim());
  cacheSvuota_("catalogo");
}

// "I miei libri": i prestiti legati a una chiave personale (nessun login: la chiave sta nel telefono
// e nel link della mail di conferma). Restituisce solo i dati del prestito e del libro, niente contatti.
function miei_(d) {
  const chiave = String(d.chiave || "");
  if (!/^[a-z0-9]{16,64}$/.test(chiave)) return { ok: true, prestiti: [], preferiti: [] };
  const libri = {}; leggiTab_("Libri").forEach(l => { libri[String(l.id)] = l; });
  const campi = ["id_prestito", "id_libro", "titolo", "data_richiesta", "data_ritiro", "data_restituzione", "stato", "scadenza"];
  let nome = "";
  const prestiti = leggiTab_("Prestiti").filter(r => String(r.chiave || "") === chiave).map(r => {
    const o = {}; campi.forEach(k => { o[k] = formatta_(r[k]); });
    const l = libri[String(r.id_libro)] || {};
    o.autori = formatta_(l.autori); o.copertina = formatta_(l.copertina); o.categoria = formatta_(l.categoria);
    nome = formatta_(r.nome) || nome;
    return o;
  });
  let righePref = []; try { righePref = leggiTab_("Preferiti"); } catch (e) {}   // senza tab (setup non ancora eseguito): nessun preferito
  const preferiti = righePref.filter(r => String(r.chiave || "") === chiave && libri[String(r.id_libro)]).map(r => {
    const l = libri[String(r.id_libro)];
    return { id_libro: String(r.id_libro), titolo: formatta_(l.titolo), autori: formatta_(l.autori), copertina: formatta_(l.copertina), categoria: formatta_(l.categoria), stato: formatta_(l.stato) };
  });
  return { ok: true, nome: nome.split(" ")[0], prestiti: prestiti, preferiti: preferiti, oggi: formatta_(new Date()) };
}

// Cuore sulla scheda del libro: aggiunge o toglie il libro dai preferiti di quella chiave (tab Preferiti).
function preferito_(d) {
  const chiave = String(d.chiave || ""), id = String(d.id_libro || "").trim();
  if (!/^[a-z0-9]{16,64}$/.test(chiave) || !/^L\d{4,}$/.test(id)) throw new Error("Richiesta non valida.");
  const sh = tab_("Preferiti");
  const righe = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues() : [];
  const trovata = righe.findIndex(r => String(r[0]) === chiave && String(r[1]) === id);
  if (d.attivo && trovata < 0) scriviRiga_("Preferiti", { chiave: chiave, id_libro: id, data: new Date() });
  if (!d.attivo && trovata >= 0) sh.deleteRow(trovata + 2);
  return { ok: true, attivo: !!d.attivo };
}

// ---- Area riservata: impostazioni ---------------------------------------------------
// Stanno nelle proprietà dello script (non nel foglio: chi apre il foglio non le cambia per sbaglio).
//   EMAIL_BIBLIOTECARIA  chi riceve gli avvisi di richieste e suggerimenti (uno o più indirizzi, separati da virgola)
//   EMAIL_RISPOSTE       a chi arrivano le risposte dei lettori alla mail di conferma (se vuoto: il primo degli avvisi)
//   ORARI_RITIRO         es. "il martedì e il giovedì dalle 17 alle 19": nella mail di conferma e sul sito
const IMPOSTAZIONI = ["EMAIL_BIBLIOTECARIA", "EMAIL_RISPOSTE", "ORARI_RITIRO"];
function impostazione_(k) { return String(PropertiesService.getScriptProperties().getProperty(k) || "").trim(); }
function indirizzoRisposte_() { return impostazione_("EMAIL_RISPOSTE") || impostazione_("EMAIL_BIBLIOTECARIA").split(",")[0].trim(); }
function testoOrari_() { const o = impostazione_("ORARI_RITIRO"); return o ? "negli orari di apertura (" + o + ")" : "negli orari di apertura"; }

function impostazioni_(d) {
  verificaPassword_(d.password);
  const prop = PropertiesService.getScriptProperties();
  const mailOk = x => /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(x);
  if (d.salva) {
    const avvisi = String(d.EMAIL_BIBLIOTECARIA || "").split(/[,;\s]+/).map(x => x.trim()).filter(Boolean);
    const sbagliate = avvisi.filter(x => !mailOk(x));
    if (sbagliate.length) throw new Error("Questo indirizzo non sembra giusto: " + sbagliate[0]);
    const risposte = String(d.EMAIL_RISPOSTE || "").trim();
    if (risposte && !mailOk(risposte)) throw new Error("L'indirizzo per le risposte non sembra giusto: " + risposte);
    const valori = { EMAIL_BIBLIOTECARIA: avvisi.join(", "), EMAIL_RISPOSTE: risposte, ORARI_RITIRO: pulisci_(d.ORARI_RITIRO, 200) };
    IMPOSTAZIONI.forEach(k => { if (valori[k]) prop.setProperty(k, valori[k]); else prop.deleteProperty(k); });
    log_("impostazioni", "", IMPOSTAZIONI.map(k => k + "=" + (valori[k] || "—")).join(" · "));
    cacheSvuota_("catalogo");   // gli orari si vedono anche sul sito
  }
  if (d.prova) {
    const a = impostazione_("EMAIL_BIBLIOTECARIA");
    if (!a) throw new Error("Prima scrivi almeno un indirizzo per gli avvisi e salva.");
    MailApp.sendEmail({ to: a, name: NOME_MITTENTE, replyTo: indirizzoRisposte_(), subject: "Prova mail della biblioteca",
      body: "Se leggi questa mail, gli avvisi delle richieste di prestito arrivano qui.\n\nRispondendo a una mail di conferma, i lettori scrivono a: " + indirizzoRisposte_() +
        "\nOrari di ritiro nelle mail: " + testoOrari_() + "\n\n" + URL_SITO });
  }
  const o = { ok: true, quota: MailApp.getRemainingDailyQuota(), mittente: Session.getEffectiveUser().getEmail() };
  IMPOSTAZIONI.forEach(k => { o[k] = impostazione_(k); });
  return o;
}

// ---- Area riservata: prestiti ------------------------------------------------------

// Elenco per la gestione: tutti i prestiti aperti (richiesto, in prestito) e gli ultimi 30 chiusi.
function prestiti_(d) {
  verificaPassword_(d.password);
  const tutti = leggiTab_("Prestiti").filter(r => r.id_prestito);
  const aperti = tutti.filter(r => ["richiesto", "in prestito"].indexOf(String(r.stato).trim()) >= 0);
  const chiusi = tutti.filter(r => ["richiesto", "in prestito"].indexOf(String(r.stato).trim()) < 0).slice(-30).reverse();
  const campi = ["id_prestito", "id_libro", "titolo", "nome", "email", "telefono", "data_richiesta", "data_ritiro", "data_restituzione", "stato", "scadenza"];
  const libri = leggiTab_("Libri").filter(l => String(l.titolo || "").trim());
  const perId = {}; libri.forEach(l => { perId[String(l.id).trim()] = l; });
  const persone = {}; elencoPersone_().forEach(p => { persone[p.nome_pubblico] = p; });
  const socio = l => {   // di chi è il libro e come contattarlo (solo nell'area riservata)
    const prop = String((l && l.proprietario) || "").trim(); if (!prop) return null;
    const p = persone[prop] || {};
    return { proprietario: prop, dove: formatta_(l.dove) || "a casa", contatto: [((p.nome || "") + " " + (p.cognome || "")).trim(), p.telefono, p.email].filter(Boolean).join(" · ") };
  };
  const pulito = r => { const o = {}; campi.forEach(k => { o[k] = formatta_(r[k]); }); const s = socio(perId[String(r.id_libro).trim()]); if (s) Object.assign(o, s); return o; };
  // libri che il catalogo dà per prenotati o in prestito, ma senza un prestito aperto: non si sa chi li ha
  const conPrestito = {}; aperti.forEach(r => { conPrestito[String(r.id_libro).trim()] = true; });
  const senza = libri
    .filter(l => STATI_APERTI.indexOf(statoLibroOccupato_(l.stato)) >= 0 && !conPrestito[String(l.id).trim()])
    .map(l => ({ id_libro: formatta_(l.id), titolo: formatta_(l.titolo), autori: formatta_(l.autori), stato: formatta_(l.stato) }));
  // libri dei soci fermi in biblioteca senza un prestito aperto: il proprietario può riprenderli (o lasciarli lì)
  const daRiconsegnare = libri
    .filter(l => String(l.proprietario || "").trim() && String(l.dove || "").trim() === "in biblioteca" && !conPrestito[String(l.id).trim()])
    .map(l => Object.assign({ id_libro: formatta_(l.id), titolo: formatta_(l.titolo), autori: formatta_(l.autori), stato: formatta_(l.stato) }, socio(l)));
  return { ok: true, aperti: aperti.map(pulito), chiusi: chiusi.map(pulito), senza: senza, daRiconsegnare: daRiconsegnare, oggi: formatta_(new Date()) };
}

const STATI_APERTI = ["richiesto", "in prestito"];
// stato del libro → stato del prestito che dovrebbe esserci ("prenotato" corrisponde a un prestito "richiesto")
function statoLibroOccupato_(stato) { const s = String(stato || "").trim(); return s === "prenotato" ? "richiesto" : s; }
// il prestito aperto (richiesto o in prestito) di un libro, se c'è; "tranne" esclude un id_prestito
function prestitoAperto_(idLibro, tranne) {
  return leggiTab_("Prestiti").find(r => String(r.id_libro).trim() === String(idLibro).trim() &&
    STATI_APERTI.indexOf(String(r.stato).trim()) >= 0 && String(r.id_prestito).trim() !== String(tranne || "")) || null;
}

// Prestito fatto di persona, registrato dall'area riservata: riga in Prestiti già "in prestito", con chi ha il libro
// e da quando (anche una data passata, per i prestiti già in corso). Il libro passa a "in prestito".
function nuovoPrestito_(d) {
  verificaPassword_(d.password);
  const nome = pulisci_(d.nome, 120), email = pulisci_(d.email, 200), telefono = pulisci_(d.telefono, 40);
  if (!nome) throw new Error("Scrivi il nome di chi prende il libro.");
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("L'indirizzo email non sembra giusto: controllalo.");
  let ritiro = new Date();
  if (d.data_ritiro) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(d.data_ritiro));
    if (m) ritiro = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12);
    if (!m || isNaN(ritiro.getTime())) throw new Error("La data di consegna non è valida.");
    if (ritiro.getTime() > Date.now() + 86400000) throw new Error("La data di consegna non può essere nel futuro.");
  }
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error("Il foglio è occupato: riprova tra qualche secondo.");
  try {
    const libro = leggiTab_("Libri").find(r => String(r.id).trim() === String(d.id_libro || "").trim());
    if (!libro) throw new Error("Libro non trovato nel catalogo: ricarica la pagina.");
    const aperto = prestitoAperto_(libro.id);
    if (aperto) throw new Error(String(aperto.stato).trim() === "richiesto"
      ? "Questo libro è già stato chiesto da " + aperto.nome + ": nella scheda Prestiti usa Consegnato (o Annulla)."
      : "Questo libro risulta già in prestito a " + aperto.nome + ": prima segnalo come restituito.");
    const id = prossimoIdPrestito_(), scad = scadenza_(ritiro);
    scriviRiga_("Prestiti", {
      id_prestito: id, id_libro: libro.id, titolo: libro.titolo, nome: nome, email: email, telefono: telefono,
      data_richiesta: ritiro, data_ritiro: ritiro, stato: "in prestito", scadenza: scad
    });
    impostaStatoLibro_(libro.id, "in prestito");
    impostaDove_(libro.id, "in biblioteca", true);
    log_("nuovoPrestito", id, libro.id + " «" + libro.titolo + "» — " + nome);
    cacheSvuota_("catalogo");
    return { ok: true, id: id, scadenza: formatta_(scad) };
  } finally {
    lock.releaseLock();
  }
}

// Libro segnato come prenotato o in prestito senza un prestito registrato, che in realtà è sullo scaffale.
function liberaLibro_(d) {
  verificaPassword_(d.password);
  const id = String(d.id_libro || "").trim();
  const aperto = prestitoAperto_(id);
  if (aperto) throw new Error("Per questo libro c'è un prestito aperto (" + aperto.nome + "): chiudilo dalla scheda Prestiti.");
  if (!impostaStatoLibro_(id, "disponibile")) throw new Error("Libro non trovato: ricarica la pagina.");
  log_("liberaLibro", id, "rimesso disponibile");
  cacheSvuota_("catalogo");
  return { ok: true };
}

// Cambio di stato dall'area riservata (stessa logica delle modifiche a mano nel foglio).
function cambiaPrestito_(d) {
  verificaPassword_(d.password);
  const stato = String(d.stato || "").trim();
  if (STATI_PRESTITO.indexOf(stato) < 0) throw new Error("Stato non valido.");
  const sh = tab_("Prestiti");
  const cId = indice_(sh, "id_prestito"), cStato = indice_(sh, "stato");
  const n = sh.getLastRow() - 1;
  if (n < 1) throw new Error("Prestito non trovato.");
  const ids = sh.getRange(2, cId, n, 1).getValues().map(r => String(r[0]).trim());
  const i = ids.indexOf(String(d.id_prestito || "").trim());
  if (i < 0) throw new Error("Prestito non trovato.");
  const riga = i + 2;
  // riapertura di un prestito chiuso: solo se nel frattempo il libro non è stato chiesto o prestato a un altro
  const prima = String(sh.getRange(riga, cStato).getValue()).trim();
  if (STATI_APERTI.indexOf(stato) >= 0 && STATI_APERTI.indexOf(prima) < 0) {
    const altro = prestitoAperto_(sh.getRange(riga, indice_(sh, "id_libro")).getValue(), ids[i]);
    if (altro) throw new Error("Non si può riaprire: nel frattempo il libro è stato " +
      (String(altro.stato).trim() === "richiesto" ? "chiesto da " : "prestato a ") + altro.nome + ".");
  }
  sh.getRange(riga, cStato).setValue(stato);
  applicaStatoPrestito_(sh, riga, stato);
  cacheSvuota_("catalogo");
  return { ok: true };
}

// Effetti di uno stato su una riga di Prestiti: date e stato del libro.
function applicaStatoPrestito_(sh, riga, stato) {
  const testa = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(h => String(h).trim());
  const c = n => testa.indexOf(n) + 1;
  const libroPer = { "richiesto": "prenotato", "in prestito": "in prestito", "restituito": "disponibile", "annullato": "disponibile" };
  const idLibro = String(sh.getRange(riga, c("id_libro")).getValue()).trim();
  if (!libroPer[stato] || !idLibro) return;
  const oggi = new Date();
  if (stato === "in prestito" && c("data_ritiro") && !sh.getRange(riga, c("data_ritiro")).getValue()) {
    sh.getRange(riga, c("data_ritiro")).setValue(oggi);
    if (c("scadenza")) sh.getRange(riga, c("scadenza")).setValue(scadenza_(oggi));
  }
  // prestito riaperto: la vecchia data di restituzione non vale più
  if (STATI_APERTI.indexOf(stato) >= 0 && c("data_restituzione") && sh.getRange(riga, c("data_restituzione")).getValue()) sh.getRange(riga, c("data_restituzione")).setValue("");
  if (stato === "restituito" && c("data_restituzione") && !sh.getRange(riga, c("data_restituzione")).getValue()) sh.getRange(riga, c("data_restituzione")).setValue(oggi);
  impostaStatoLibro_(idLibro, libroPer[stato]);
  // libro di un socio consegnato o restituito: è passato dalla biblioteca, e lì torna
  if (stato === "in prestito" || stato === "restituito") impostaDove_(idLibro, "in biblioteca", true);
  log_("stato prestito", sh.getRange(riga, c("id_prestito")).getValue(), idLibro + " → " + stato);
}

// ---- Area riservata: modifica dei libri ------------------------------------------------

// Aggiorna i campi di un libro esistente (per id). Con rimuovi=true la riga passa nel tab Rimossi.
// Lo stato non si cambia da qui: lo decidono i prestiti (scheda Prestiti, "Registra un prestito").
function modificaLibro_(d) {
  verificaPassword_(d.password);
  const sh = tab_("Libri");
  const cId = indice_(sh, "id");
  const n = sh.getLastRow() - 1;
  if (n < 1) throw new Error("Libro non trovato.");
  const ids = sh.getRange(2, cId, n, 1).getValues().map(r => String(r[0]).trim());
  const i = ids.indexOf(String(d.id || "").trim());
  if (i < 0) throw new Error("Libro non trovato: ricarica la pagina.");
  const riga = i + 2;
  const testa = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(h => String(h).trim());
  const c = k => testa.indexOf(k) + 1;

  if (d.rimuovi) {
    const aperto = prestitoAperto_(d.id);
    if (aperto) throw new Error("Questo libro ha un prestito aperto (" + aperto.nome + "): chiudilo prima dalla scheda Prestiti.");
    const valori = sh.getRange(riga, 1, 1, sh.getLastColumn()).getValues()[0];
    const obj = {}; testa.forEach((h, k) => { if (h) obj[h] = valori[k]; });
    obj.data_rimozione = new Date(); obj.motivo = pulisci_(d.motivo, 200);
    scriviRiga_("Rimossi", obj);
    sh.deleteRow(riga);
    log_("rimuoviLibro", d.id, String(obj.titolo || "") + (obj.motivo ? " — " + obj.motivo : ""));
    cacheSvuota_("catalogo");
    return { ok: true, rimosso: true };
  }

  const titolo = pulisci_(d.titolo, 300);
  if (!titolo) throw new Error("Manca il titolo.");
  const isbn = d.isbn ? normalizzaIsbn_(d.isbn) : "";
  if (d.isbn && !isbn) throw new Error("ISBN non valido: controlla le cifre.");
  const categoria = pulisci_(d.categoria, 100);
  const categorie = categorie_();
  if (categorie.length && categorie.indexOf(categoria) < 0) throw new Error("Scegli uno scaffale dall'elenco.");
  const nuovi = {
    isbn: isbn, titolo: titolo, autori: pulisci_(d.autori, 300), editore: pulisci_(d.editore, 150), anno: pulisci_(d.anno, 10),
    categoria: categoria, copertina: /^https:\/\//.test(String(d.copertina || "")) ? pulisci_(d.copertina, 500) : "",
    trama: pulisci_(d.trama, 3000), genere: pulisci_(d.genere, 100), collana: pulisci_(d.collana, 150)
  };
  // libro di un socio: proprietario (dal tab Persone, vuoto = della biblioteca), dove si trova, in pausa
  if (d.proprietario !== undefined && c("proprietario")) {
    const prop = pulisci_(d.proprietario, 80);
    if (prop && !trovaPersona_(prop)) throw new Error("Socio non trovato: sceglilo dall'elenco o aggiungilo.");
    nuovi.proprietario = prop;
    if (c("dove")) nuovi.dove = prop ? (LUOGHI.indexOf(String(d.dove)) >= 0 ? String(d.dove) : (String(sh.getRange(riga, c("dove")).getValue()).trim() || "a casa")) : "";
  }
  if (d.pausa !== undefined && c("stato")) {
    const stato = String(sh.getRange(riga, c("stato")).getValue()).trim() || "disponibile";
    if (d.pausa && stato === "disponibile") nuovi.stato = "in pausa";
    else if (!d.pausa && stato === "in pausa") nuovi.stato = "disponibile";
    else if (d.pausa && stato !== "in pausa") throw new Error("Il libro ora è " + stato + ": si può mettere in pausa quando torna disponibile.");
  }
  Object.keys(nuovi).forEach(k => { if (c(k)) sh.getRange(riga, c(k)).setValue(nuovi[k]); });
  log_("modificaLibro", d.id, titolo);
  cacheSvuota_("catalogo");
  return { ok: true, id: d.id };
}

// ---- Area riservata: soci che prestano i propri libri ---------------------------------
// Tab Persone: una riga per socio. "nome_pubblico" (es. "Massimo S.") è l'unica cosa che va sul sito e fa da
// identificativo: è quello scritto nella colonna "proprietario" del tab Libri. I contatti restano qui.

function elencoPersone_() {
  let righe = []; try { righe = leggiTab_("Persone"); } catch (e) {}   // senza tab (setup non ancora rieseguito): nessun socio
  return righe.filter(r => String(r.nome_pubblico || "").trim()).map(r => {
    const o = {}; ["nome_pubblico", "nome", "cognome", "email", "telefono", "note"].forEach(k => { o[k] = formatta_(r[k]); }); return o;
  });
}
function trovaPersona_(nomePubblico) {
  const n = String(nomePubblico || "").trim();
  return n ? elencoPersone_().find(p => p.nome_pubblico === n) || null : null;
}

// "Massimo S."; se c'è già un altro socio con lo stesso nome pubblico si allunga il cognome quanto basta
// ("Massimo Sa.", "Massimo Se."); con nome e cognome identici si aggiunge un numero.
function nomePubblico_(nome, cognome, occupati) {
  const preso = x => occupati.some(o => norm_(o) === norm_(x));
  for (let k = 1; k <= cognome.length; k++) {
    const prova = nome + " " + cognome.slice(0, k).trim() + (k < cognome.length ? "." : "");
    if (cognome[k - 1] !== " " && !preso(prova)) return prova;
  }
  for (let n = 2; ; n++) { const prova = nome + " " + cognome + " " + n; if (!preso(prova)) return prova; }
}

function persone_(d) {
  verificaPassword_(d.password);
  const quanti = {};
  leggiTab_("Libri").forEach(l => { const p = String(l.proprietario || "").trim(); if (p && String(l.titolo || "").trim()) quanti[p] = (quanti[p] || 0) + 1; });
  return { ok: true, persone: elencoPersone_().map(p => Object.assign(p, { libri: quanti[p.nome_pubblico] || 0 })) };
}

// Nuovo socio, oppure (con "nome_pubblico" di una riga esistente) correzione dei suoi dati.
// Se cambiano nome o cognome il nome pubblico si ricalcola e si aggiorna anche sui suoi libri.
function salvaPersona_(d) {
  verificaPassword_(d.password);
  const nome = pulisci_(d.nome, 60), cognome = pulisci_(d.cognome, 60), email = pulisci_(d.email, 200), telefono = pulisci_(d.telefono, 40);
  if (!nome || !cognome) throw new Error("Scrivi nome e cognome del socio.");
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("L'indirizzo email non sembra giusto: controllalo.");
  if (!email && !telefono) throw new Error("Serve almeno un contatto: telefono o email.");
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error("Il foglio è occupato: riprova tra qualche secondo.");
  try {
    const sh = tab_("Persone");
    const testa = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(h => String(h).trim());
    const c = k => testa.indexOf(k) + 1;
    const n = sh.getLastRow() - 1;
    const nomi = n > 0 ? sh.getRange(2, c("nome_pubblico"), n, 1).getValues().map(r => String(r[0]).trim()) : [];
    const vecchio = pulisci_(d.nome_pubblico, 80);
    let pubblico;
    if (vecchio) {
      const i = nomi.indexOf(vecchio);
      if (i < 0) throw new Error("Socio non trovato: ricarica la pagina.");
      const riga = i + 2;
      const stesso = String(sh.getRange(riga, c("nome")).getValue()).trim() === nome && String(sh.getRange(riga, c("cognome")).getValue()).trim() === cognome;
      pubblico = stesso ? vecchio : nomePubblico_(nome, cognome, nomi.filter((x, k) => k !== i));
      const nuovi = { nome_pubblico: pubblico, nome: nome, cognome: cognome, email: email, telefono: telefono, note: pulisci_(d.note, 300) };
      Object.keys(nuovi).forEach(k => { if (c(k)) sh.getRange(riga, c(k)).setValue(nuovi[k]); });
      if (pubblico !== vecchio) {
        SpreadsheetApp.flush();   // il menu a tendina della colonna "proprietario" deve già vedere il nome nuovo
        const libri = tab_("Libri"), cP = indice_(libri, "proprietario"), m = libri.getLastRow() - 1;
        if (m > 0) {
          const col = libri.getRange(2, cP, m, 1), valori = col.getValues();
          valori.forEach(r => { if (String(r[0]).trim() === vecchio) r[0] = pubblico; });
          col.setValues(valori);
        }
        cacheSvuota_("catalogo");
      }
      log_("modificaPersona", pubblico, vecchio !== pubblico ? "prima: " + vecchio : "");
    } else {
      const gia = elencoPersone_().find(p => norm_(p.nome + " " + p.cognome) === norm_(nome + " " + cognome) &&
        ((email && p.email.toLowerCase() === email.toLowerCase()) || (telefono && p.telefono.replace(/\D/g, "") === telefono.replace(/\D/g, ""))));
      if (gia) return { ok: true, nome_pubblico: gia.nome_pubblico, esistente: true, persone: elencoPersone_() };
      pubblico = nomePubblico_(nome, cognome, nomi);
      scriviRiga_("Persone", { nome_pubblico: pubblico, nome: nome, cognome: cognome, email: email, telefono: telefono, note: pulisci_(d.note, 300), data: new Date() });
      log_("nuovaPersona", pubblico, "");
    }
    return { ok: true, nome_pubblico: pubblico, persone: elencoPersone_() };
  } finally {
    lock.releaseLock();
  }
}

// Libro di un socio: segna dove si trova. "in biblioteca" quando il socio lo porta; "a casa" quando lo riprende
// (non con un prestito aperto: il libro serve in biblioteca).
function spostaLibro_(d) {
  verificaPassword_(d.password);
  const id = String(d.id_libro || "").trim(), dove = String(d.dove || "").trim();
  if (LUOGHI.indexOf(dove) < 0) throw new Error("Luogo non valido.");
  if (dove === "a casa") {
    const aperto = prestitoAperto_(id);
    if (aperto) throw new Error(String(aperto.stato).trim() === "richiesto"
      ? "Questo libro è stato chiesto da " + aperto.nome + ": prima consegnalo o annulla la richiesta."
      : "Questo libro è in prestito a " + aperto.nome + ": prima segnalo come restituito.");
  }
  if (!impostaDove_(id, dove, false)) throw new Error("Libro non trovato tra quelli dei soci: ricarica la pagina.");
  log_("spostaLibro", id, dove);
  cacheSvuota_("catalogo");
  return { ok: true };
}

// Scrive "dove" sul libro; vale solo per i libri con un proprietario. soloSeDiverso: non riscrive lo stesso valore.
function impostaDove_(idLibro, dove, soloSeDiverso) {
  const sh = tab_("Libri");
  const testa = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(h => String(h).trim());
  const cId = testa.indexOf("id") + 1, cP = testa.indexOf("proprietario") + 1, cD = testa.indexOf("dove") + 1;
  if (!cP || !cD || sh.getLastRow() < 2) return false;   // foglio senza le colonne nuove: niente libri dei soci
  const ids = sh.getRange(2, cId, sh.getLastRow() - 1, 1).getValues().map(r => String(r[0]).trim());
  const i = ids.indexOf(String(idLibro).trim());
  if (i < 0 || !String(sh.getRange(i + 2, cP).getValue()).trim()) return false;
  if (!soloSeDiverso || String(sh.getRange(i + 2, cD).getValue()).trim() !== dove) sh.getRange(i + 2, cD).setValue(dove);
  return true;
}

// ---- Lista dei desideri ----------------------------------------------------------------

// Dal sito: "suggerisci un libro". Nome e mail facoltativi.
function desiderio_(d) {
  const titolo = pulisci_(d.titolo, 200);
  if (!titolo) throw new Error("Scrivi almeno il titolo.");
  const email = pulisci_(d.email, 200);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("L'indirizzo email non sembra giusto: controllalo.");
  const id = "D" + String(leggiTab_("Desideri").filter(r => r.id_desiderio).length + 1).padStart(4, "0");
  scriviRiga_("Desideri", { id_desiderio: id, data: new Date(), titolo: titolo, autore: pulisci_(d.autore, 200), nota: pulisci_(d.nota, 500),
    nome: pulisci_(d.nome, 120), email: email, stato: "nuovo" });
  log_("desiderio", id, titolo);
  try {
    const a = impostazione_("EMAIL_BIBLIOTECARIA");
    if (a) MailApp.sendEmail({ to: a, name: NOME_MITTENTE, subject: "Libro suggerito: " + titolo,
      body: ["Qualcuno ha suggerito un libro per la biblioteca (" + id + ")", "", "Titolo: " + titolo, "Autore: " + (pulisci_(d.autore, 200) || "—"),
        "Nota: " + (pulisci_(d.nota, 500) || "—"), "", "Da: " + (pulisci_(d.nome, 120) || "anonimo") + (email ? " <" + email + ">" : ""),
        "", "Lo trovi nell'area riservata, scheda Desideri, e nel foglio: " + SpreadsheetApp.getActiveSpreadsheet().getUrl()].join("\n") });
  } catch (err) { console.error("Avviso desiderio non inviato: " + err); }
  return { ok: true, id: id };
}

function desideri_(d) {
  verificaPassword_(d.password);
  const campi = ["id_desiderio", "data", "titolo", "autore", "nota", "nome", "email", "stato"];
  const lista = leggiTab_("Desideri").filter(r => r.id_desiderio).reverse().map(r => { const o = {}; campi.forEach(k => { o[k] = formatta_(r[k]); }); return o; });
  return { ok: true, desideri: lista };
}

function cambiaDesiderio_(d) {
  verificaPassword_(d.password);
  const stato = String(d.stato || "").trim();
  if (STATI_DESIDERIO.indexOf(stato) < 0) throw new Error("Stato non valido.");
  const sh = tab_("Desideri");
  const cId = indice_(sh, "id_desiderio"), cStato = indice_(sh, "stato");
  const n = sh.getLastRow() - 1;
  const ids = n > 0 ? sh.getRange(2, cId, n, 1).getValues().map(r => String(r[0]).trim()) : [];
  const i = ids.indexOf(String(d.id_desiderio || "").trim());
  if (i < 0) throw new Error("Suggerimento non trovato.");
  sh.getRange(i + 2, cStato).setValue(stato);
  return { ok: true };
}

function scadenza_(dataRitiro) {
  const d = new Date(dataRitiro); d.setMonth(d.getMonth() + MESI_PRESTITO); return d;
}

function impostaStatoLibro_(idLibro, stato) {
  const sh = tab_("Libri");
  const cId = indice_(sh, "id"), cStato = indice_(sh, "stato");
  const ultima = sh.getLastRow();
  if (ultima < 2) return false;
  const ids = sh.getRange(2, cId, ultima - 1, 1).getValues().map(r => String(r[0]).trim());
  const i = ids.indexOf(String(idLibro).trim());
  if (i < 0) return false;
  sh.getRange(i + 2, cStato).setValue(stato);
  return true;
}

function prossimoIdPrestito_() {
  const max = leggiTab_("Prestiti").reduce((m, r) => {
    const n = /^P(\d+)$/.exec(String(r.id_prestito || ""));
    return n ? Math.max(m, Number(n[1])) : m;
  }, 0);
  return "P" + String(max + 1).padStart(4, "0");
}

// Ricerca per ISBN nel catalogo nazionale SBN (opac.sbn.it), che copre quasi tutti i libri pubblicati in Italia.
// Il servizio non accetta chiamate dirette dal browser, per questo passa da qui. Dà titolo, autori, editore, anno (niente copertine).
// Servizio non documentato ufficialmente: se cambia, la pagina continua a funzionare con Google Books e Open Library.
function cercaSbn_(v) {
  const isbn = normalizzaIsbn_(v || "");
  if (!isbn) return { ok: false, errore: "ISBN non valido." };
  const cache = CacheService.getScriptCache();
  const salvato = cache.get("sbn_" + isbn);
  if (salvato) return JSON.parse(salvato);
  let out;
  try {
    const r = UrlFetchApp.fetch("https://opac.sbn.it/opacmobilegw/search.json?isbn=" + isbn, { muteHttpExceptions: true, followRedirects: true });
    if (r.getResponseCode() !== 200) return { ok: false, errore: "SBN ha risposto " + r.getResponseCode() };
    const rec = (JSON.parse(r.getContentText()).briefRecords || [])[0];
    out = rec ? Object.assign({ ok: true, trovato: true }, campiSbn_(rec)) : { ok: true, trovato: false };
  } catch (err) {
    return { ok: false, errore: "SBN non raggiungibile: " + (err.message || err) };
  }
  try { cache.put("sbn_" + isbn, JSON.stringify(out), 21600); } catch (err) {}
  return out;
}

// "Limonov / Emmanuel Carrère ; traduzione di …" · "Carrère, Emmanuel <1957- >" · "Milano : Adelphi, 2012"
function campiSbn_(rec) {
  const p = s => String(s || "").replace(/\*/g, "").replace(/\s*<[^>]*>/g, "").replace(/\s+/g, " ").trim();
  const parti = p(rec.titolo).split(" / ");
  const titolo = parti[0].split(/ [:;=] | \. - /)[0].trim();
  let autori = (parti[1] || "").split(/ ; | \. - /)[0].replace(/\[[^\]]*\]/g, "").replace(/\s*\.\s*$/, "").trim();
  if (!autori && rec.autorePrincipale) {
    const a = p(rec.autorePrincipale).split(", ");
    autori = a.length === 2 ? a[1] + " " + a[0] : a.join(" ");
  }
  const pub = p(rec.pubblicazione);
  const ed = /:\s*([^,;:]+)/.exec(pub);
  const anni = pub.match(/\d{4}/g);
  return { titolo: titolo, autori: autori, editore: ed ? ed[1].trim() : "", anno: anni ? anni[anni.length - 1] : "" };
}

// Ricerca per ISBN su Google Books: è l'unica fonte che dà la trama, e dà anche la copertina.
// Passa da qui e non dal browser perché senza chiave Google risponde 429 (quota anonima condivisa con tutti):
// la chiave sta nella proprietà script GOOGLE_BOOKS_KEY e così non finisce nel codice pubblico del sito.
function cercaGoogleBooks_(v) {
  const isbn = normalizzaIsbn_(v || "");
  if (!isbn) return { ok: false, errore: "ISBN non valido." };
  const cache = CacheService.getScriptCache();
  const salvato = cache.get("gb2_" + isbn);
  if (salvato) return JSON.parse(salvato);
  let out;
  try {
    let trovato = null;
    for (const q of ["isbn:" + isbn, isbn]) {   // alcune edizioni si trovano solo senza "isbn:"
      const it = (chiediGoogleBooks_("volumes?q=" + q + "&maxResults=1").items || [])[0];
      if (it && it.volumeInfo) { trovato = it; break; }
    }
    if (!trovato) out = { ok: true, trovato: false };
    else {
      out = Object.assign({ ok: true, trovato: true }, campiGoogleBooks_(trovato.volumeInfo));
      out.trama_da = out.trama ? "ricerca per ISBN" : "";
      // La ricerca per ISBN quasi mai riporta la trama: sta nella scheda completa del volume. Se non c'è nemmeno lì,
      // si guardano le altre edizioni italiane dello stesso libro. Se qui qualcosa va storto, restano gli altri dati.
      if (!out.trama) {
        try {
          out.trama = tramaGoogleBooks_(chiediGoogleBooks_("volumes/" + encodeURIComponent(trovato.id)).volumeInfo || {});
          if (out.trama) out.trama_da = "scheda del volume";
        } catch (err) { out.nota = String(err.message || err); }
      }
      if (!out.trama && out.titolo) {
        try {
          const altra = tramaAltraEdizione_(out.titolo, out.autori, trovato.id);
          if (altra) { out.trama = altra; out.trama_da = "altra edizione"; }
        } catch (err) { out.nota = String(err.message || err); }
      }
    }
  } catch (err) {
    return { ok: false, errore: /^Google Books ha risposto/.test(err.message || "") ? err.message : "Google Books non raggiungibile: " + (err.message || err) };
  }
  if (!out.nota) try { cache.put("gb2_" + isbn, JSON.stringify(out), 21600); } catch (err) {}   // con un tentativo fallito si riprova alla prossima
  return out;
}

// Una richiesta a Google Books ("volumes?q=…" oppure "volumes/ID"): il JSON, oppure un errore che dice che cosa ha risposto.
function chiediGoogleBooks_(url) {
  const key = PropertiesService.getScriptProperties().getProperty("GOOGLE_BOOKS_KEY");
  const r = googleBooks_("https://www.googleapis.com/books/v1/" + url + (url.indexOf("?") < 0 ? "?" : "&") + "country=IT" + (key ? "&key=" + key : ""));
  const codice = r.getResponseCode();
  if (codice === 200) return JSON.parse(r.getContentText());
  let perche = ""; try { perche = JSON.parse(r.getContentText()).error.message; } catch (e) {}
  throw new Error("Google Books ha risposto " + codice + (key ? "" : " (manca la chiave GOOGLE_BOOKS_KEY)") + (perche ? ": " + perche : ""));
}

// La trama di un'altra edizione italiana dello stesso libro: stesso titolo e stesso autore (le regole delle copertine).
// La ricerca quasi mai riporta la trama, quindi delle prime 3 edizioni che corrispondono si apre la scheda completa.
// Senza autore non si cerca: il titolo da solo aggancia libri diversi («Sapori in festa» senza autore aveva preso la
// trama del libro di un cuoco), e una trama sbagliata sul sito è peggio di nessuna trama.
function tramaAltraEdizione_(titolo, autori, giaVisto) {
  const cognome = cognome_(autori);
  if (!cognome) return "";
  const q = encodeURIComponent(titoloBase_(titolo) + (cognome ? " " + cognome : ""));
  const items = chiediGoogleBooks_("volumes?q=" + q + "&maxResults=10&printType=books&langRestrict=it").items || [];
  let aperte = 0;
  for (const it of items) {
    const vi = it.volumeInfo || {};
    if (it.id === giaVisto || (vi.language && vi.language !== "it")) continue;
    if (!corrisponde_(titolo, autori, (vi.title || "") + (vi.subtitle ? ": " + vi.subtitle : ""), vi.authors || [])) continue;
    let trama = tramaGoogleBooks_(vi);
    if (!trama && aperte < 3) { aperte++; trama = tramaGoogleBooks_(chiediGoogleBooks_("volumes/" + encodeURIComponent(it.id)).volumeInfo || {}); }
    if (trama) return trama;
  }
  return "";
}

// Sotto i 60 caratteri non è una trama (capita "Romanzo", o una riga di catalogo).
function tramaGoogleBooks_(v) {
  const t = pulisci_(String(v.description || "").replace(/<\/?(br|p|div|li)[^>]*>/gi, " ").replace(/<[^>]+>/g, ""), 3000);
  return t.length >= 60 ? t : "";
}

function campiGoogleBooks_(v) {
  const img = (v.imageLinks && (v.imageLinks.thumbnail || v.imageLinks.smallThumbnail)) || "";
  return {
    titolo: pulisci_(v.title, 300),
    autori: pulisci_((v.authors || []).join(", "), 300),
    editore: pulisci_(v.publisher, 150),
    anno: (String(v.publishedDate || "").match(/\d{4}/) || [""])[0],
    trama: tramaGoogleBooks_(v),
    copertina: img.replace(/^http:/, "https:").replace("&edge=curl", "")
  };
}

// Prova dall'editor (e concede il permesso di collegarsi a siti esterni): cerca due ISBN su SBN e su Google Books.
// Per Google Books scrive anche se la chiave c'è, quanto è lunga la trama trovata e da dove viene.
// I risultati restano in memoria 6 ore: per riprovare subito gli stessi ISBN, cambiali qui sotto.
function provaIsbn() {
  const isbn = ["9788845928987", "9788842092995", "9788804668237"];
  isbn.forEach(i => console.log("SBN " + i + " → " + JSON.stringify(cercaSbn_(i))));
  console.log("Chiave GOOGLE_BOOKS_KEY impostata: " + !!PropertiesService.getScriptProperties().getProperty("GOOGLE_BOOKS_KEY"));
  isbn.forEach(i => {
    const g = cercaGoogleBooks_(i);
    console.log("Google Books " + i + " → " + (!g.ok ? g.errore : !g.trovato ? "nessun risultato" : "«" + g.titolo + "», trama di " + g.trama.length + " caratteri" + (g.trama_da ? " (da: " + g.trama_da + ")" : "") + ", copertina " + (g.copertina ? "sì" : "no") + (g.nota ? " — " + g.nota : "")));
  });
}

// Foto della copertina scattata dall'area riservata (JPEG già ritagliato e ridotto dal browser).
function caricaCopertina_(d) {
  verificaPassword_(d.password);
  const m = /^data:image\/(jpeg|png|webp);base64,(.+)$/.exec(String(d.immagine || ""));
  if (!m) throw new Error("Immagine non valida.");
  const byte = Utilities.base64Decode(m[2]);
  if (byte.length > 3 * 1024 * 1024) throw new Error("Immagine troppo grande.");
  const nome = (normalizzaIsbn_(d.isbn || "") || pulisci_(d.titolo, 60) || "copertina") + " " +
    Utilities.formatDate(new Date(), FUSO, "yyyy-MM-dd HH.mm") + "." + (m[1] === "jpeg" ? "jpg" : m[1]);
  const file = cartellaCopertine_().createFile(Utilities.newBlob(byte, "image/" + m[1], nome));
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  log_("copertina", file.getId(), nome);
  return { ok: true, id: file.getId(), url: "https://drive.google.com/thumbnail?id=" + file.getId() + "&sz=w600" };
}

function cartellaCopertine_() {
  const prop = PropertiesService.getScriptProperties();
  const id = prop.getProperty("CARTELLA_COPERTINE");
  if (id) { try { return DriveApp.getFolderById(id); } catch (err) {} }
  const cartella = DriveApp.createFolder("Biblioteca Circolo Aurora – copertine");
  prop.setProperty("CARTELLA_COPERTINE", cartella.getId());
  return cartella;
}

// ---- Copertine dal foglio -----------------------------------------------------------
// UNA funzione per tutto. Per ogni libro senza copertina prova prima con l'ISBN (Google Books, Open Library, Amazon)
// e poi per titolo e autore (Google Books, poi Open Library); se trova per titolo scrive anche l'ISBN dell'edizione
// trovata in "isbn_trovato" (non in "isbn": è un'altra edizione, la copertina può differire dalla copia fisica).
// Segna in "copertina_cercata" cosa ha provato, così non riprova. Lavora 4 minuti e mezzo, salva, e si
// riprogramma da sola dopo un minuto, al massimo MAX_RIPRESE volte per lancio: si lancia UNA volta dall'editor
// e si segue l'avanzamento nel tab Log (righe "copertine"). Per fermarla prima: fermaCopertine.
// Se Google risponde "troppe richieste" (429: quota giornaliera di 1000, si azzera alle 9 ora italiana) aspetta
// mezz'ora e riprova da sola. La quota si alza da Google Cloud (Quote → Books API → Queries per day).
const MAX_RIPRESE = 10;   // poi si ferma da sola: rilanciare a mano per continuare
function cercaCopertine(e) {
  const inizio = Date.now();
  const prop = PropertiesService.getScriptProperties();
  if (!e) prop.setProperty("COPERTINE_RIPRESE", "0");   // lanciata a mano dall'editor: si riparte a contare
  const riprese = Number(prop.getProperty("COPERTINE_RIPRESE") || 0);
  if (riprese >= MAX_RIPRESE) { fermaCopertine(); log_("copertine", "", "Fermata dopo " + MAX_RIPRESE + " riprese: rilancia cercaCopertine per continuare."); return; }
  const sh = tab_("Libri");
  const testa = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(h => String(h).trim());
  const c = n => { const i = testa.indexOf(n); if (i < 0) throw new Error("Manca la colonna " + n + ": esegui setup."); return i + 1; };
  const cIsbn = c("isbn"), cTit = c("titolo"), cAut = c("autori"), cCop = c("copertina"), cCerc = c("copertina_cercata"), cTrov = c("isbn_trovato");
  const n = sh.getLastRow() - 1;
  if (n < 1) return;
  const v = sh.getRange(2, 1, n, sh.getLastColumn()).getValues();
  // le scritture si accumulano e si salvano a blocchi (cella per cella era lentissimo)
  const cop = v.map(r => [r[cCop - 1]]), cerc = v.map(r => [r[cCerc - 1]]), trov = v.map(r => [r[cTrov - 1]]);
  const salva = () => { sh.getRange(2, cCop, n).setValues(cop); sh.getRange(2, cCerc, n).setValues(cerc); sh.getRange(2, cTrov, n).setValues(trov); };
  let fatti = 0, trovate = 0, restano = 0;
  const chiudi = msg => { salva(); cacheSvuota_("catalogo"); console.log(msg); log_("copertine", "", msg); };
  for (let i = 0; i < n; i++) {
    const r = v[i], k = normalizzaIsbn_(r[cIsbn - 1]), titolo = String(r[cTit - 1] || "").trim(), marca = cerc[i][0];
    if (cop[i][0] || !titolo) continue;
    // marcatore vecchio (solo data): con ISBN era stato provato solo l'ISBN, senza ISBN era già stato provato il titolo
    const titoloFatto = /titolo/.test(String(marca)) || (marca instanceof Date && !k);
    if (titoloFatto) { restano++; continue; }
    if (Date.now() - inizio > 270000) {
      prop.setProperty("COPERTINE_RIPRESE", String(riprese + 1));
      chiudi("Pausa " + (riprese + 1) + "/" + MAX_RIPRESE + ": " + fatti + " controllati, " + trovate + " copertine trovate. Riparte da sola tra un minuto.");
      riprogramma_("cercaCopertine", 1);
      return;
    }
    let url = "", isbnTrovato = "";
    if (k && !marca) url = copertinaPerIsbn_(k);
    if (!url) {
      try { const t = cercaPerTitolo_(titolo, String(r[cAut - 1] || "")); if (t) { url = t.copertina; isbnTrovato = t.isbn; } }
      catch (err) {
        if (/429/.test(String(err))) {   // quota di Google esaurita (1000 al giorno, si azzera alle 9 ora italiana): riprova da sola ogni mezz'ora
          prop.setProperty("COPERTINE_RIPRESE", String(riprese + 1));
          chiudi("Pausa " + (riprese + 1) + "/" + MAX_RIPRESE + ": quota Google Books esaurita, riprovo tra mezz'ora. " + String(err).replace(/^Error: /, "") + " (" + fatti + " controllati, " + trovate + " trovate)");
          riprogramma_("cercaCopertine", 30);
          return;
        }
      }
    }
    if (url) { cop[i][0] = url; if (isbnTrovato && !k) trov[i][0] = isbnTrovato; trovate++; } else restano++;
    cerc[i][0] = (k ? "isbn+titolo " : "titolo ") + Utilities.formatDate(new Date(), FUSO, "dd/MM/yyyy HH:mm");
    fatti++;
    if (fatti % 25 === 0) salva();
  }
  fermaCopertine();
  chiudi("finito: " + fatti + " controllati, " + trovate + " copertine trovate. Senza copertina restano " + restano + " libri già cercati: per riprovarli esegui riprovaCopertine e poi di nuovo cercaCopertine.");
}

// Trigger a tempo per continuare da sola; fermaCopertine li toglie (si può eseguire anche a mano per interrompere).
function riprogramma_(nome, minuti) {
  fermaTrigger_(nome);
  ScriptApp.newTrigger(nome).timeBased().after(minuti * 60 * 1000).create();
}
function fermaTrigger_(nome) {
  ScriptApp.getProjectTriggers().forEach(t => { if (t.getHandlerFunction() === nome) ScriptApp.deleteTrigger(t); });
}
function fermaCopertine() { fermaTrigger_("cercaCopertine"); }

// Copertine trovate a mano: tab "Importa" con colonne "id" (L0001…) oppure "isbn", e "copertina" (indirizzo immagine).
// Scrive la copertina sul libro corrispondente (anche sopra una vecchia) e nel Log elenca gli id non trovati.
function importaCopertine() {
  const righe = leggiTab_("Importa").filter(r => String(r.copertina || "").trim());
  if (!righe.length) { console.log("Nel tab Importa non ci sono righe con la copertina."); return; }
  const sh = tab_("Libri");
  const testa = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(h => String(h).trim());
  const cId = testa.indexOf("id") + 1, cIsbn = testa.indexOf("isbn") + 1, cCop = testa.indexOf("copertina") + 1;
  const n = sh.getLastRow() - 1;
  const ids = sh.getRange(2, cId, n).getValues().map(r => String(r[0]).trim());
  const isbn = sh.getRange(2, cIsbn, n).getValues().map(r => normalizzaIsbn_(r[0]));
  const cop = sh.getRange(2, cCop, n).getValues();
  let messe = 0; const nonTrovati = [];
  righe.forEach(r => {
    let i = -1;
    if (r.id) i = ids.indexOf(String(r.id).trim());
    else if (r.isbn) i = isbn.indexOf(normalizzaIsbn_(r.isbn));
    if (i < 0) { nonTrovati.push(r.id || r.isbn); return; }
    cop[i][0] = String(r.copertina).trim(); messe++;
  });
  sh.getRange(2, cCop, n).setValues(cop);
  cacheSvuota_("catalogo");
  const msg = messe + " copertine importate." + (nonTrovati.length ? " Non trovati: " + nonTrovati.join(", ") : "");
  console.log(msg); log_("copertine", "", "importa: " + msg);
}

// Cancella il segno "già cercato" dei libri ancora senza copertina, così cercaCopertine li riprova
// (utile dopo aver corretto titoli/autori nel foglio o aggiunto la chiave di Google Books).
function riprovaCopertine() {
  const sh = tab_("Libri");
  const testa = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(h => String(h).trim());
  const cCop = testa.indexOf("copertina") + 1, cCerc = testa.indexOf("copertina_cercata") + 1;
  const n = sh.getLastRow() - 1;
  if (n < 1 || !cCop || !cCerc) return;
  const cop = sh.getRange(2, cCop, n).getValues(), cerc = sh.getRange(2, cCerc, n).getValues();
  let azzerati = 0;
  for (let i = 0; i < n; i++) if (!cop[i][0] && cerc[i][0]) { cerc[i][0] = ""; azzerati++; }
  sh.getRange(2, cCerc, n).setValues(cerc);
  console.log(azzerati + " libri da ricercare. Ora esegui cercaCopertine.");
}

// Per capire PERCHÉ un libro non si trova: prende 12 libri a caso senza copertina (o quelli con la cella
// "copertina_cercata" uguale a "?") e scrive nel registro cosa hanno risposto le fonti e perché è stato scartato.
// Non modifica il foglio.
function diagnosiCopertine() {
  const libri = leggiTab_("Libri").filter(l => l.titolo && !l.copertina);
  const scelti = libri.filter(l => String(l.copertina_cercata).trim() === "?");
  const lista = scelti.length ? scelti : libri.slice().sort(() => Math.random() - 0.5).slice(0, 12);
  console.log("Senza copertina: " + libri.length + " libri. Ne provo " + lista.length + (scelti.length ? " (quelli segnati con ?)" : "") + ".\n");
  lista.forEach(l => {
    const righe = [l.id + " · " + l.titolo + " — " + (l.autori || "(senza autore)")];
    const k = normalizzaIsbn_(l.isbn);
    if (k) {
      const u = copertinaPerIsbn_(k);
      righe.push("  ISBN " + k + ": " + (u ? "trovata " + u : "nessuna copertina su Google Books, Open Library, Amazon"));
    } else righe.push("  senza ISBN");
    try {
      const e = cercaPerTitolo_(String(l.titolo), String(l.autori || ""), righe);
      righe.push(e ? "  → TROVATA " + e.copertina : "  → niente di buono");
    } catch (err) { righe.push("  Google Books: " + err); }
    console.log(righe.join("\n"));
  });
}

// ---- Trame dal foglio ---------------------------------------------------------------
// Per ogni libro senza trama la chiede a Google Books: con l'ISBN (ricerca, scheda del volume, altre edizioni italiane)
// e, se l'ISBN manca o Google non lo conosce, per titolo e autore. Scrive la trama e segna in "trama_cercata" com'è
// andata ("trovata (da dove) data" oppure "niente data"), così non riprova. Le trame "da altra edizione" o "per titolo"
// vengono da un'edizione diversa dalla copia fisica: conviene dar loro un'occhiata.
// Funziona come cercaCopertine: lavora 4 minuti e mezzo, salva e riparte da sola dopo un minuto, al massimo MAX_RIPRESE
// volte per lancio; con la quota di Google esaurita (429) riprova dopo mezz'ora. Si lancia UNA volta dall'editor e si
// segue nel tab Log (righe "trame"). Per fermarla: fermaTrame. Prima di lanciarla conviene diagnosiTrame, che non scrive niente.
// Ogni libro costa da 2 a 7 richieste a Google Books (quota: 1000 al giorno).
function cercaTrame(e) {
  const inizio = Date.now();
  const prop = PropertiesService.getScriptProperties();
  if (!e) prop.setProperty("TRAME_RIPRESE", "0");   // lanciata a mano dall'editor: si riparte a contare
  const riprese = Number(prop.getProperty("TRAME_RIPRESE") || 0);
  if (riprese >= MAX_RIPRESE) { fermaTrame(); log_("trame", "", "Fermata dopo " + MAX_RIPRESE + " riprese: rilancia cercaTrame per continuare."); return; }
  const sh = tab_("Libri");
  let testa = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(h => String(h).trim());
  if (testa.indexOf("trama_cercata") < 0) {   // colonna nuova: si aggiunge in fondo, senza passare da setup
    sh.getRange(1, sh.getLastColumn() + 1).setValue("trama_cercata").setFontWeight("bold");
    testa.push("trama_cercata");
  }
  const c = n => { const i = testa.indexOf(n); if (i < 0) throw new Error("Manca la colonna " + n + ": esegui setup."); return i + 1; };
  const cIsbn = c("isbn"), cTit = c("titolo"), cAut = c("autori"), cTrama = c("trama"), cCerc = c("trama_cercata");
  const n = sh.getLastRow() - 1;
  if (n < 1) return;
  const v = sh.getRange(2, 1, n, testa.length).getValues();
  const trame = v.map(r => [r[cTrama - 1]]), cerc = v.map(r => [r[cCerc - 1]]);
  // Si scrivono solo le righe toccate (non tutta la colonna: nel frattempo qualcuno può aver scritto una trama a mano),
  // e solo se il titolo in quella riga è ancora lo stesso (nel frattempo il foglio può essere stato riordinato).
  let daScrivere = [];
  const salva = () => {
    if (!daScrivere.length) return;
    const ora = sh.getRange(2, cTit, n).getValues();
    daScrivere.forEach(i => {
      if (String(ora[i][0] || "").trim() !== String(v[i][cTit - 1] || "").trim()) return;
      if (trame[i][0]) sh.getRange(i + 2, cTrama).setValue(trame[i][0]);
      sh.getRange(i + 2, cCerc).setNumberFormat("@").setValue(cerc[i][0]);
    });
    daScrivere = [];
  };
  let fatti = 0, trovate = 0, restano = 0, errori = 0;
  const conto = () => fatti + " controllati, " + trovate + " trame trovate" + (errori ? ", " + errori + " saltati per errore" : "");
  const chiudi = msg => { salva(); cacheSvuota_("catalogo"); console.log(msg); log_("trame", "", msg); };
  const pausa = (minuti, msg) => {
    prop.setProperty("TRAME_RIPRESE", String(riprese + 1));
    chiudi("Pausa " + (riprese + 1) + "/" + MAX_RIPRESE + ": " + msg + " (" + conto() + ")");
    riprogramma_("cercaTrame", minuti);
  };
  for (let i = 0; i < n; i++) {
    const titolo = String(v[i][cTit - 1] || "").trim();
    if (String(trame[i][0] || "").trim() || !titolo) continue;
    if (cerc[i][0]) { restano++; continue; }
    if (Date.now() - inizio > 270000) { pausa(1, "riparte da sola tra un minuto."); return; }
    const t = tramaPerLibro_(v[i][cIsbn - 1], titolo, String(v[i][cAut - 1] || ""));
    if (t.errore) {
      if (/ 429/.test(t.errore)) { pausa(30, "quota Google Books esaurita, riprovo tra mezz'ora. " + t.errore); return; }
      errori++; console.log(titolo + ": " + t.errore);   // non si segna: si riprova al prossimo lancio
      if (errori >= 10 && !trovate) { chiudi("Fermata: Google Books dà errore a ogni libro. L'ultimo: " + t.errore); fermaTrame(); return; }
      continue;
    }
    const quando = Utilities.formatDate(new Date(), FUSO, "dd/MM/yyyy HH:mm");
    if (t.trama) { trame[i][0] = t.trama; cerc[i][0] = "trovata (" + t.da + ") " + quando; trovate++; }
    else { cerc[i][0] = "niente " + quando; restano++; }
    daScrivere.push(i); fatti++;
    if (fatti % 25 === 0) salva();
    Utilities.sleep(150);
  }
  fermaTrame();
  chiudi("finito: " + conto() + ". Senza trama restano " + restano + " libri già cercati: per riprovarli esegui riprovaTrame e poi di nuovo cercaTrame.");
}
function fermaTrame() { fermaTrigger_("cercaTrame"); }

// La trama di un libro del foglio: { trama, da } (trama vuota se Google Books non ce l'ha) oppure { errore }.
function tramaPerLibro_(isbn, titolo, autori) {
  const k = normalizzaIsbn_(isbn || "");
  let conIsbn = null;
  if (k) {
    conIsbn = cercaGoogleBooks_(k);
    if (!conIsbn.ok) return { errore: conIsbn.errore };
    if (conIsbn.trovato && conIsbn.trama) return { trama: conIsbn.trama, da: conIsbn.trama_da };
    if (conIsbn.nota) return { errore: conIsbn.nota };   // un tentativo è fallito: non si può dire che la trama non c'è
  }
  // senza ISBN, o con un ISBN che Google Books non conosce: per titolo e autore, come stanno scritti nel foglio.
  // (Se l'ISBN è stato trovato, le altre edizioni sono già state guardate: si riprova solo se il foglio ha un titolo diverso.)
  if (conIsbn && conIsbn.trovato && norm_(titoloBase_(conIsbn.titolo)) === norm_(titoloBase_(titolo))) return { trama: "", da: "" };
  try { const t = tramaAltraEdizione_(titolo, autori); return { trama: t, da: t ? "per titolo" : "" }; }
  catch (err) { return { errore: String(err.message || err) }; }
}

// Cancella il segno "già cercata" dei libri ancora senza trama, così cercaTrame li riprova
// (utile dopo aver corretto ISBN, titoli o autori nel foglio).
function riprovaTrame() {
  const sh = tab_("Libri");
  const testa = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(h => String(h).trim());
  const cTrama = testa.indexOf("trama") + 1, cCerc = testa.indexOf("trama_cercata") + 1;
  const n = sh.getLastRow() - 1;
  if (n < 1 || !cTrama || !cCerc) { console.log("Niente da riprovare: cercaTrame non è ancora stata eseguita."); return; }
  const trame = sh.getRange(2, cTrama, n).getValues(), cerc = sh.getRange(2, cCerc, n).getValues();
  let azzerati = 0;
  for (let i = 0; i < n; i++) if (!String(trame[i][0] || "").trim() && cerc[i][0]) { cerc[i][0] = ""; azzerati++; }
  sh.getRange(2, cCerc, n).setValues(cerc);
  console.log(azzerati + " libri da ricercare. Ora esegui cercaTrame.");
}

// Prova senza scrivere niente: dice quanti libri sono senza trama, ne prende 15 a caso (o quelli con "?" nella cella
// "trama_cercata") e scrive nel registro che cosa troverebbe cercaTrame, con l'inizio di ogni trama.
function diagnosiTrame() {
  const tutti = leggiTab_("Libri").filter(l => l.titolo);
  const libri = tutti.filter(l => !String(l.trama || "").trim());
  const scelti = libri.filter(l => String(l.trama_cercata || "").trim() === "?");
  const lista = scelti.length ? scelti : libri.slice().sort(() => Math.random() - 0.5).slice(0, 15);
  console.log("Senza trama: " + libri.length + " libri su " + tutti.length + " (" + libri.filter(l => normalizzaIsbn_(l.isbn)).length + " con ISBN). Ne provo " + lista.length + (scelti.length ? " (quelli segnati con ?)" : " a caso") + ".\n");
  let trovate = 0;
  lista.forEach(l => {
    const t = tramaPerLibro_(l.isbn, String(l.titolo), String(l.autori || ""));
    if (t.trama) trovate++;
    console.log(l.id + " · " + l.titolo + " — " + (l.autori || "(senza autore)") + (normalizzaIsbn_(l.isbn) ? "" : " · senza ISBN") + "\n  → " +
      (t.errore ? "ERRORE: " + t.errore : t.trama ? "trovata (" + t.da + "), " + t.trama.length + " caratteri: " + t.trama.slice(0, 140) + "…" : "niente"));
  });
  console.log("\nTrovate " + trovate + " trame su " + lista.length + ".");
}

// Confronto: tutte le parole "significative" del nostro titolo devono stare nel titolo trovato (o viceversa)
// e il cognome del primo autore deve comparire tra gli autori trovati (bastano le prime 4 lettere: le
// traslitterazioni variano). Chi chiama passa "diario" (un array) per sapere il motivo di uno scarto.
function norm_(s) { return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim(); }
function parole_(s) { return norm_(s).split(" ").filter(w => w.length > 2 && ["the", "and", "del", "della", "dei", "degli", "delle", "con", "per", "una", "uno", "gli", "nel", "nella", "vol"].indexOf(w) < 0); }
// Titolo "base": la parte prima di due punti o punto (via sottotitoli e "Vol. 2"), se resta qualcosa di sensato
function titoloBase_(t) { const p = String(t || "").split(/[.:]/)[0].trim(); return parole_(p).length >= 2 || parole_(t).length < 2 ? p : String(t || "").trim(); }
function cognome_(autori) {
  const primo = String(autori || "").split(/[,;]/)[0].trim();
  if (!primo || /^aa\.?\s?vv/i.test(primo)) return "";
  return norm_(primo).split(" ").filter(w => w.length > 1).pop() || "";
}
function corrisponde_(titolo, autori, tTrovato, aTrovati, diario) {
  const a = parole_(titoloBase_(titolo));
  // il titolo trovato vale sia intero sia senza sottotitolo (dopo i due punti): basta che una delle due forme vada bene
  const forme = [parole_(tTrovato)]; if (tTrovato.indexOf(":") > 0) forme.unshift(parole_(tTrovato.split(":")[0]));
  const scarta = m => { if (diario) diario.push("    scartato «" + tTrovato + "» (" + (aTrovati || []).join(", ") + "): " + m); return false; };
  const dentro = (x, y) => x.every(w => y.indexOf(w) >= 0);
  const perche = forme.map(b => {
    if (!a.length || !b.length) return "titolo vuoto";
    if (!dentro(a, b)) return "non contiene tutte le parole del nostro titolo";
    if (b.length > a.length * 2 + 1) return "titolo troppo diverso";
    if (a.length === 1 && b.length > 1) return "titolo di una parola: serve uguale";
    return "";
  });
  if (perche.every(Boolean)) return scarta(perche[perche.length - 1]);
  const cognome = cognome_(autori);
  if (!cognome) return true;
  if (norm_(aTrovati.join(" ") + " " + tTrovato).indexOf(cognome.slice(0, 4)) >= 0) return true;   // vale anche nel sottotitolo ("Colloquio di Mario Telò…")
  // senza autori nella fonte (capita con i libri vecchi): va bene solo se il titolo coincide parola per parola
  if (!aTrovati.length && forme.some(b => b.length === a.length && dentro(a, b))) return true;
  return scarta(aTrovati.length ? "autore diverso da " + cognome : "fonte senza autore e titolo non identico");
}

// Cerca per titolo e autore: Google Books (prima una ricerca stretta, poi una larga), poi Open Library.
function cercaPerTitolo_(titolo, autori, diario) {
  const cognome = cognome_(autori), base = titoloBase_(titolo);
  const key = PropertiesService.getScriptProperties().getProperty("GOOGLE_BOOKS_KEY");
  const nota = m => { if (diario) diario.push("  " + m); };
  // 1) Google Books, una sola ricerca a parole libere (quella "stretta" con intitle/inauthor non trovava mai niente).
  //    country=IT è obbligatorio dai server di Apps Script, altrimenti 403 "Cannot determine user location".
  {
    Utilities.sleep(key ? 150 : 500);
    const q = encodeURIComponent(base + (cognome ? " " + cognome : ""));
    const r = googleBooks_("https://www.googleapis.com/books/v1/volumes?q=" + q + "&maxResults=10&printType=books&country=IT" + (key ? "&key=" + key : ""));
    let perche = ""; if (r.getResponseCode() !== 200) { try { perche = JSON.parse(r.getContentText()).error.message; } catch (e) {} }
    if (r.getResponseCode() === 429) throw new Error("429 troppe richieste: " + perche);
    if (r.getResponseCode() !== 200) nota("Google Books: risposta " + r.getResponseCode() + (perche ? " — " + perche : ""));
    const items = r.getResponseCode() === 200 ? JSON.parse(r.getContentText()).items || [] : [];
    if (r.getResponseCode() === 200) nota("Google Books: " + items.length + " risultati");
    for (const it of items) {
      const vi = it.volumeInfo || {};
      const img = vi.imageLinks && (vi.imageLinks.thumbnail || vi.imageLinks.smallThumbnail);
      if (!img) { nota("    «" + (vi.title || "") + "» senza copertina"); continue; }
      if (!corrisponde_(titolo, autori, (vi.title || "") + (vi.subtitle ? ": " + vi.subtitle : ""), vi.authors || [], diario)) continue;
      const id13 = (vi.industryIdentifiers || []).find(x => x.type === "ISBN_13");
      return { copertina: img.replace(/^http:/, "https:").replace("&edge=curl", ""), isbn: id13 ? id13.identifier : "" };
    }
  }
  // 2) Open Library (lenta e con poche copertine italiane: solo se Google non ha trovato niente)
  const u = "https://openlibrary.org/search.json?title=" + encodeURIComponent(base) + (cognome ? "&author=" + encodeURIComponent(cognome) : "") + "&limit=5&fields=title,author_name,cover_i,isbn,language";
  try {
    const o = UrlFetchApp.fetch(u, { muteHttpExceptions: true });
    if (o.getResponseCode() === 200) {
      const docs = JSON.parse(o.getContentText()).docs || [];
      nota("Open Library: " + docs.length + " risultati per «" + base + "»" + (cognome ? " + " + cognome : ""));
      for (const d of docs) {
        if (!d.cover_i) { nota("    «" + (d.title || "") + "» senza copertina"); continue; }
        if (!corrisponde_(titolo, autori, d.title || "", d.author_name || [], diario)) continue;
        const isbn = (d.isbn || []).find(x => /^97[89]\d{10}$/.test(x)) || "";
        return { copertina: "https://covers.openlibrary.org/b/id/" + d.cover_i + "-M.jpg", isbn: isbn };
      }
    } else nota("Open Library: risposta " + o.getResponseCode());
  } catch (e) { nota("Open Library: errore " + e); }
  return null;
}

// Google Books dai server di Apps Script risponde spesso 503 "temporarily unavailable" a caso: si riprova una volta.
function googleBooks_(url) {
  let r;
  for (let t = 0; t < 2; t++) {
    if (t) Utilities.sleep(400);
    r = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
    if (r.getResponseCode() !== 503) break;
  }
  return r;
}

function copertinaPerIsbn_(isbn) {
  const prova = (url, minimo) => {
    try {
      const r = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: true });
      return r.getResponseCode() === 200 && r.getBlob().getBytes().length > minimo ? url : "";
    } catch (e) { return ""; }
  };
  try {
    const key = PropertiesService.getScriptProperties().getProperty("GOOGLE_BOOKS_KEY");
    const r = googleBooks_("https://www.googleapis.com/books/v1/volumes?q=isbn:" + isbn + "&maxResults=1&country=IT" + (key ? "&key=" + key : ""));
    const v = r.getResponseCode() === 200 ? (JSON.parse(r.getContentText()).items || [])[0] : null;
    const img = v && v.volumeInfo && v.volumeInfo.imageLinks && (v.volumeInfo.imageLinks.thumbnail || v.volumeInfo.imageLinks.smallThumbnail);
    if (img) return img.replace(/^http:/, "https:").replace("&edge=curl", "");
  } catch (e) {}
  const ol = prova("https://covers.openlibrary.org/b/isbn/" + isbn + "-M.jpg?default=false", 1000);
  if (ol) return ol.replace("?default=false", "");
  const i10 = isbn10_(isbn);
  return i10 ? prova("https://images-na.ssl-images-amazon.com/images/P/" + i10 + ".01.L.jpg", 1000) : "";   // 43 byte = immagine vuota
}

function isbn10_(i13) {
  if (!/^978\d{10}$/.test(i13)) return "";
  const b = i13.slice(3, 12);
  const k = (11 - b.split("").reduce((t, c, i) => t + Number(c) * (10 - i), 0) % 11) % 11;
  return b + (k === 10 ? "X" : String(k));
}

// Da eseguire una volta dall'editor: concede il permesso di usare Drive e crea la cartella delle copertine.
function provaDrive() {
  console.log("Cartella delle copertine: " + cartellaCopertine_().getUrl());
}

// Da eseguire una volta dall'editor: concede il permesso di mandare mail e ne manda una di prova.
function provaMail() {
  const a = PropertiesService.getScriptProperties().getProperty("EMAIL_BIBLIOTECARIA") || Session.getEffectiveUser().getEmail();
  MailApp.sendEmail({ to: a, name: NOME_MITTENTE, subject: "Prova mail della biblioteca",
    body: "Se leggi questa mail, le notifiche delle richieste di prestito funzionano.\n\n" + URL_SITO });
  console.log("Mail di prova inviata a " + a + ". Mail rimaste oggi: " + MailApp.getRemainingDailyQuota());
}

// ---- Setup ---------------------------------------------------------------------------

function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ss.setSpreadsheetTimeZone(FUSO);

  Object.keys(TAB).forEach(nome => {
    const sh = ss.getSheetByName(nome) || ss.insertSheet(nome);
    if (!sh.getRange(1, 1).getValue()) sh.getRange(1, 1, 1, TAB[nome].length).setValues([TAB[nome]]);
    else {
      // fogli già creati: aggiunge in fondo le colonne nuove (es. "collana"), senza toccare le altre
      const presenti = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(h => String(h).trim());
      const nuove = TAB[nome].filter(h => presenti.indexOf(h) < 0);
      if (nuove.length) sh.getRange(1, sh.getLastColumn() + 1, 1, nuove.length).setValues([nuove]);
    }
    sh.getRange(1, 1, 1, sh.getLastColumn()).setFontWeight("bold");
    sh.setFrozenRows(1);
  });

  // Config: categorie iniziali
  const cfg = ss.getSheetByName("Config");
  if (cfg.getLastRow() < 2) cfg.getRange(2, 1, CATEGORIE_INIZIALI.length, 1).setValues(CATEGORIE_INIZIALI.map(c => [c]));

  // Libri: ISBN come testo, menu per categoria e stato
  const libri = ss.getSheetByName("Libri");
  colonna_(libri, "isbn").setNumberFormat("@");
  colonna_(libri, "data_inserimento").setNumberFormat("dd/mm/yyyy");
  colonna_(libri, "copertina_cercata").setNumberFormat("@");
  colonna_(libri, "categoria").setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInRange(cfg.getRange("A2:A"), true).setAllowInvalid(false).build());
  colonna_(libri, "stato").setDataValidation(menu_(STATI_LIBRO));
  // libri dei soci: proprietario dal tab Persone (colonna nome_pubblico), dove si trova il libro
  const persone = ss.getSheetByName("Persone");
  colonna_(libri, "proprietario").setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInRange(colonna_(persone, "nome_pubblico"), true).setAllowInvalid(false).build());
  colonna_(libri, "dove").setDataValidation(menu_(LUOGHI));
  colonna_(persone, "telefono").setNumberFormat("@");
  colonna_(persone, "data").setNumberFormat("dd/mm/yyyy");

  // Prestiti: formati e menu prima, formula della scadenza per ultima
  const pre = ss.getSheetByName("Prestiti");
  ["data_richiesta", "data_ritiro", "data_restituzione", "scadenza"].forEach(c => colonna_(pre, c).setNumberFormat("dd/mm/yyyy"));
  colonna_(pre, "telefono").setNumberFormat("@");
  colonna_(pre, "stato").setDataValidation(menu_(STATI_PRESTITO));
  // la scadenza (data_ritiro + 2 mesi) la scrive lo script quando il prestito passa a "in prestito"
  // o quando si cambia a mano data_ritiro (vedi onEdit); niente formule, che dipendono dalla lingua del foglio
  pre.getRange(1, indice_(pre, "scadenza")).setValue("scadenza");

  colonna_(ss.getSheetByName("Desideri"), "stato").setDataValidation(menu_(STATI_DESIDERIO));
  colonna_(ss.getSheetByName("Log"), "timestamp").setNumberFormat("dd/mm/yyyy hh:mm:ss");
  colonna_(ss.getSheetByName("Preferiti"), "data").setNumberFormat("dd/mm/yyyy hh:mm");

  // via il "Foglio1" vuoto creato con il file
  ss.getSheets().forEach(sh => {
    if (!TAB[sh.getName()] && sh.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(sh);
  });
  ss.setActiveSheet(libri);
  cacheSvuota_("catalogo");
}

// Da eseguire a mano se il sito mostra dati vecchi.
function svuotaCache() { cacheSvuota_("catalogo"); }

// Prova veloce dall'editor: quanti libri legge e quali categorie.
function prova() {
  const c = catalogo_();
  console.log(c.libri.length + " libri; categorie: " + c.categorie.join(", "));
  console.log("Password impostata: " + !!PropertiesService.getScriptProperties().getProperty("ADMIN_PASSWORD"));
}

// ---- Foglio ----------------------------------------------------------------------------

function tab_(nome) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(nome);
  if (!sh) throw new Error("Manca il tab " + nome + ": esegui setup.");
  return sh;
}

// Righe del tab come oggetti {intestazione: valore}
function leggiTab_(nome) {
  const valori = tab_(nome).getDataRange().getValues();
  const testa = valori.shift().map(h => String(h).trim());
  return valori.map(r => {
    const o = {};
    testa.forEach((h, i) => { if (h) o[h] = r[i]; });
    return o;
  });
}

// Aggiunge una riga mettendo ogni valore sotto l'intestazione con lo stesso nome
function scriviRiga_(nome, obj) {
  const sh = tab_(nome);
  const testa = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(h => String(h).trim());
  let ultima = 0;
  const riga = testa.map((h, i) => { if (obj[h] !== undefined && obj[h] !== "") ultima = i + 1; return obj[h] === undefined ? "" : obj[h]; });
  sh.appendRow(riga.slice(0, Math.max(ultima, 1)));   // non tocca le colonne a destra (es. formule)
}

function log_(azione, id, dettaglio) {
  try { scriviRiga_("Log", { timestamp: new Date(), azione: azione, id: id, dettaglio: dettaglio }); } catch (err) { console.error(err); }
}

// Tab "Mappa" (facoltativo): disegno della scaffalatura. Ogni colonna è una scaffalatura (prima riga: il nome,
// es. "Scaffale 1"), sotto i ripiani dall'alto in basso con il nome dello scaffale/categoria che ci sta.
function mappa_() {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName("Mappa");
  if (!sh || sh.getLastRow() < 2) return null;
  return sh.getDataRange().getValues().map(r => r.map(v => String(v || "").trim()));
}

function categorie_() {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName("Config");
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().map(r => String(r[0]).trim()).filter(String);
}

function prossimoId_(libri) {
  const max = libri.reduce((m, r) => {
    const n = /^L(\d+)$/.exec(String(r.id || ""));
    return n ? Math.max(m, Number(n[1])) : m;
  }, 0);
  return "L" + String(max + 1).padStart(4, "0");
}

// Colonna con quell'intestazione: vale anche se l'intestazione è prodotta da una formula
// (es. "scadenza") e la formula non ha ancora un risultato.
function indice_(sh, intestazione) {
  const riga = sh.getRange(1, 1, 1, sh.getLastColumn());
  const valori = riga.getValues()[0], formule = riga.getFormulas()[0];
  const i = valori.findIndex((v, k) => String(v).trim() === intestazione || formule[k].indexOf('"' + intestazione + '"') >= 0);
  if (i < 0) throw new Error("Nel tab " + sh.getName() + " manca la colonna " + intestazione);
  return i + 1;
}
function colonna_(sh, intestazione) { return sh.getRange(2, indice_(sh, intestazione), sh.getMaxRows() - 1, 1); }
function lettera_(sh, intestazione) { return sh.getRange(1, indice_(sh, intestazione)).getA1Notation().replace(/\d+/g, ""); }
function menu_(valori) { return SpreadsheetApp.newDataValidation().requireValueInList(valori, true).setAllowInvalid(false).build(); }

// ---- Utilità ----------------------------------------------------------------------------

function verificaPassword_(p) {
  const giusta = PropertiesService.getScriptProperties().getProperty("ADMIN_PASSWORD");
  if (!giusta) throw new Error("Password non impostata nelle proprietà dello script.");
  if (String(p || "") !== giusta) {
    Utilities.sleep(1500);   // rallenta i tentativi a caso
    throw new Error("Password errata.");
  }
}

// ISBN-10 o ISBN-13, con o senza trattini → ISBN-13 di sole cifre; "" se non valido.
function normalizzaIsbn_(v) {
  const s = String(v).toUpperCase().replace(/[^0-9X]/g, "");
  const cifra13 = b => (10 - b.split("").reduce((t, c, i) => t + Number(c) * (i % 2 ? 3 : 1), 0) % 10) % 10;
  if (/^\d{13}$/.test(s)) return cifra13(s.slice(0, 12)) === Number(s[12]) ? s : "";
  if (/^\d{9}[\dX]$/.test(s)) {
    const somma = s.split("").reduce((t, c, i) => t + (c === "X" ? 10 : Number(c)) * (10 - i), 0);
    if (somma % 11) return "";
    const base = "978" + s.slice(0, 9);
    return base + cifra13(base);
  }
  return "";
}

function pulisci_(v, max) {
  return String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, max || 500);
}

function formatta_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, FUSO, "yyyy-MM-dd");
  return v == null ? "" : String(v).trim();
}

// La cache accetta valori fino a 100 KB: il catalogo si divide in pezzi.
function cacheLeggi_(chiave) {
  const c = CacheService.getScriptCache();
  const n = Number(c.get(chiave + "_n"));
  if (!n) return null;
  const chiavi = [];
  for (let i = 0; i < n; i++) chiavi.push(chiave + "_" + i);
  const parti = c.getAll(chiavi);
  if (chiavi.some(k => parti[k] == null)) return null;
  return chiavi.map(k => parti[k]).join("");
}
function cacheScrivi_(chiave, testo, secondi) {
  const PEZZO = 40000, valori = {};
  const n = Math.max(1, Math.ceil(testo.length / PEZZO));
  for (let i = 0; i < n; i++) valori[chiave + "_" + i] = testo.slice(i * PEZZO, (i + 1) * PEZZO);
  valori[chiave + "_n"] = String(n);
  try { CacheService.getScriptCache().putAll(valori, secondi); } catch (err) { console.warn("Cache non scritta: " + err); }
}
function cacheSvuota_(chiave) { CacheService.getScriptCache().remove(chiave + "_n"); }

function json_(testo) { return ContentService.createTextOutput(testo).setMimeType(ContentService.MimeType.JSON); }
function risposta_(obj) { return json_(JSON.stringify(obj)); }
