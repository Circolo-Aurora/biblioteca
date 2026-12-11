#!/usr/bin/env python3
"""Pulisce un export dell'app «My Library» (LaMiaLibreria…xlsx) e prepara il file per importaLibri.

  python3 strumenti/pulisci_mylibrary.py export.xlsx pulito.xlsx --proprietario "Massimo S."

Il file prodotto ha un solo foglio, «Importa libri», con le colonne del tab Libri: si carica nel Google Sheet
(File → Importa → Carica → «Inserisci nuovi fogli») e poi dall'editor Apps Script si esegue importaLibri.
La colonna «da_controllare» dice cosa è stato corretto o resta dubbio: importaLibri la ignora.
Serve openpyxl (pip install openpyxl).
"""
import argparse, re, sys, unicodedata
import openpyxl

COLONNE = ["isbn", "titolo", "autori", "editore", "anno", "categoria", "genere", "trama", "proprietario", "dove", "da_controllare"]

# Etichette libere dell'export → categoria del catalogo (la prima che compare decide) …
CATEGORIE = [
    (r"intelligenza artificiale", "Intelligenza artificiale"),
    (r"cucina|cuc8na|cibo", "Cucina e gastronomia"),
    (r"botanica|zoologia|scienz", "Natura e scienze"),
    (r"storia|costume|societ|reference|paesaggio|territorio", "Storia e costume"),
]
# … e quello che resta diventa «genere» (parole chiave, corrette)
GENERI = {"social science": "società", "societa'": "società", "lwtteratura": "letteratura", "curiosita'": "curiosità",
          "comicita'": "comicità", "scienze": "scienza", "reference": "", "cuc8na": "", "cucina": "", "cibo": ""}
GENERI_DOPPI = ["social science", "intelligenza artificiale"]

MINUSCOLE = {"di", "de", "del", "della", "dei", "degli", "delle", "da", "e", "ed", "il", "la", "le", "lo", "i", "gli", "in", "a", "al", "per", "con", "su"}

EDITORI = {  # scritture sbagliate o del distributore → editore
    "newton comtpon": "Newton Compton", "giunti psychometrics": "Giunti", "gius.laterza & figli spa": "Laterza",
    "editori laterza": "Laterza", "brand: edizioni polistampa": "Polistampa", "edizioni polistampa": "Polistampa",
    "mondadori bruno": "Bruno Mondadori", "feltrinelli editore": "Feltrinelli", "garzanti libri": "Garzanti",
    "de vecchi livre": "De Vecchi", "vallardi a.": "Vallardi", "i garzanti vallardi": "Garzanti Vallardi", "rai libri": "Rai Libri",
    "edt": "EDT", "sei": "SEI", "edb": "EDB", "apogeo": "Apogeo", "edifir": "Edifir", "sala i": "Salani", "l'unita'": "L'Unità",
    "coop": "Coop", "lions club": "Lions Club", "la loggia": "La Loggia", "micromega": "MicroMega", "il sole 24 ore": "Il Sole 24 Ore",
    "corriere della sera": "Corriere della Sera", "libreria editrice fiorentina": "Libreria Editrice Fiorentina",
    "comune borgo san lorenzo": "Comune di Borgo San Lorenzo", "bardiccio": "", "comunicazione": "", "generic": "", ".": "",
}
EDITORI_NOTI = {"bibliotheca culinaria", "bollati boringhieri", "dedalo", "edagricole", "edizioni clichy", "gribaudo", "idea libri",
                "marsilio", "tarka", "youcanprint", "il segnalibro"}   # scritti in maiuscolo nell'export, ma sono editori veri
# «MONDADORI» nell'export è spesso il distributore: l'editore vero si legge dal prefisso dell'ISBN
PREFISSI_EDITORE = {"9788804": "Mondadori", "9788806": "Einaudi", "9788817": "Rizzoli", "9788856": "Piemme", "9788865189": "Bruno Mondadori"}

AUTORI = {  # autori-ente che l'app ha spezzato in «cognome, nome»
    "a.a.v.v": "AA.VV.", "aa.vv.": "AA.VV.", "aa. vv.": "AA.VV.", "vv., aa.": "AA.VV.", "vari": "AA.VV.", "vv, aa": "AA.VV.",
    "alice, quaderni": "Quaderni di Alice", "arsia, arsia": "Arsia", "loggia, dei lanzi": "Loggia dei Lanzi", "la, loggia": "La Loggia",
    "la, repubblica": "La Repubblica", "micro, mega": "MicroMega", "editrice, fiorentina": "Libreria Editrice Fiorentina",
    "coop, tu": "Coop", "sagre, feste": "", "lions, club": "Lions Club", "borgo, s.lorenzo": "Comune di Borgo San Lorenzo",
    "gonnelli, 1586": "Gonnelli", "corriere della sera, log in": "Corriere della Sera", "i quaderni, le scienze": "Le Scienze",
    "sera, corriere della": "Corriere della Sera", "post, il": "Il Post", "elisa, cappelli": "Elisa Cappelli",
    "isabella e livio, dalla ragione": "Isabella Dalla Ragione, Livio Dalla Ragione", "lydia, diana di santafiora": "Lydia (Diana di Santafiora)",
    "neri serneri, sim9ne": "Simone Neri Serneri", "caraveco, il sole 24": "", "l'unita', .": "L'Unità", "montanari": "Massimo Montanari",
}
CODE_TITOLO = r"(?:[.:]|\s[-–])?\s*(?:Nuova ediz\.?|Ediz\. (?:illustrata|a colori|multilingue|italiana e inglese|integrale|ampliata)|Con gadget|\(con DVD\))\s*$"


def senza_accenti(s):
    return "".join(c for c in unicodedata.normalize("NFD", s) if not unicodedata.combining(c))

def spazi(s):
    return re.sub(r"\s+", " ", str(s if s is not None else "")).strip()

def accenti(s):  # civilta' → civiltà
    return re.sub(r"(?<=[a-z]t)a'(?=\W|$)", "à", s)

def maiuscolette(s):  # «BOLLATI BORINGHIERI» → «Bollati Boringhieri»
    parole = s.lower().split(" ")
    return " ".join(p if i and p in MINUSCOLE else p[:1].upper() + p[1:] for i, p in enumerate(parole))

def isbn13(grezzo):
    """(isbn, nota): ISBN-13 valido, oppure "" con il motivo."""
    g = spazi(grezzo)
    if not g: return "", ""
    s = re.sub(r"[^0-9X]", "", g.upper())
    cifra = lambda b: (10 - sum(int(c) * (3 if i % 2 else 1) for i, c in enumerate(b)) % 10) % 10
    if re.search(r"[A-Z]{2,}:", g.upper()): return "", "codice non ISBN tolto (" + g + ")"
    if re.fullmatch(r"\d{9}[\dX]", s):
        if sum((10 if c == "X" else int(c)) * (10 - i) for i, c in enumerate(s)) % 11: return "", "ISBN-10 sbagliato tolto (" + g + ")"
        b = "978" + s[:9]; return b + str(cifra(b)), ""
    if re.fullmatch(r"\d{13}", s) and cifra(s[:12]) == int(s[12]):
        if s.startswith("977"): return "", "codice di periodico (ISSN), non ISBN: tolto (" + g + ")"
        if s[:3] in ("978", "979"): return s, ""
    return "", "codice non ISBN tolto (" + g + ")"

def autori(grezzo):
    fuori, note = [], []
    for a in spazi(grezzo).split(";"):
        a = spazi(a); k = a.lower()
        if k in AUTORI: a = AUTORI[k]
        else:
            a = re.sub(r",\s*\.$", "", a)                      # «Slow Food, .» → «Slow Food»
            a = spazi(re.sub(r"<[^>]*>", "", a)).strip(",")    # «Giannelli, Luca <1960- >»
            if "," in a:
                cognome, nome = [spazi(x.strip(", ")) for x in a.split(",", 1)]
                a = (nome + " " + cognome).strip()
            a = accenti(a)
            if a and a == a.lower(): a = maiuscolette(a)
        if a and a not in fuori: fuori.append(a)
    if len(fuori) > 2: note.append("più di due autori: possono esserci traduttori o curatori")
    return ", ".join(fuori), note

def titolo(grezzo):
    t = spazi(grezzo)
    t = re.sub(r"\s*/\s.*$", "", t)                           # «Titolo / Autore, Autore»
    while re.search(CODE_TITOLO, t): t = re.sub(CODE_TITOLO, "", t)
    t = re.sub(r"([a-zà-ù])([.:])([A-Za-z])", r"\1\2 \3", t)   # «regionale:la» → «regionale: la»
    t = re.sub(r"\s{2,}", " ", accenti(t))
    if t == t.upper() and re.search(r"[A-Z]{4}", t): t = t[:1] + t[1:].lower()
    return t.rstrip(" .")

def editore(grezzo, isbn):
    e = spazi(grezzo); k = e.lower()
    if k == "mondadori":
        return next((v for p, v in PREFISSI_EDITORE.items() if isbn.startswith(p)), ""), ([] if any(isbn.startswith(p) for p in PREFISSI_EDITORE) else ["editore «MONDADORI» nell'export: forse è il distributore, tolto"])
    if k in EDITORI: return EDITORI[k], []
    if e == e.upper() and re.search(r"[A-Z]{3}", e): return maiuscolette(e), ([] if k in EDITORI_NOTI else ["editore tutto maiuscolo: potrebbe essere il nome della collana"])
    return accenti(e), []

def anno(grezzo, isbn):
    d = spazi(grezzo)
    if not d: return "", []
    m = re.search(r"(\d{4})$", d)
    if not m: return "", ["data non leggibile (" + d + ")"]
    a = int(m.group(1))
    if d == "01/01/1970": return "", ["anno assente nell'export (01/01/1970)"]
    if isbn and a < 1967: return "", ["anno " + str(a) + " incompatibile con l'ISBN: tolto"]
    if a == 1900: return "", ["anno 1900: sembra un segnaposto, tolto"]
    return str(a), []

def categoria(grezzo, tit):
    c = spazi(grezzo).lower(); note = []
    base = c
    if not c:
        base = senza_accenti(tit).lower()
        base = "intelligenza artificiale" if "intelligenza artificiale" in base else "cucina" if re.search(r"cucin|ricett|tavola|toscana|gambero", base) else "costume" if re.search(r"usanze|maniere|creanza", base) else ""
        note.append("categoria assente nell'export: " + ("dedotta dal titolo" if base else "da scegliere"))
    cat = next((nome for rx, nome in CATEGORIE if re.search(rx, base)), "")
    resto = c
    for d in GENERI_DOPPI: resto = resto.replace(d, " " + d.replace(" ", "_") + " ")
    generi = []
    for p in resto.split():
        p = p.replace("_", " "); p = GENERI.get(p, p)
        if p and p != cat.lower() and p not in generi: generi.append(p)
    return cat, ", ".join(generi), note

def chiave(t, a):
    return re.sub(r"[^a-z0-9]+", " ", senza_accenti(t + " " + a).lower()).strip()

def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("export"); ap.add_argument("uscita")
    ap.add_argument("--proprietario", default="", help="nome pubblico del socio, come nel tab Persone (es. «Massimo S.»); vuoto = libri della biblioteca")
    ap.add_argument("--dove", default="a casa", choices=["a casa", "in biblioteca"])
    ap.add_argument("--foglio", default="Libri", help="foglio dell'export da leggere")
    o = ap.parse_args()

    ws = openpyxl.load_workbook(o.export, read_only=True)[o.foglio]
    righe = list(ws.iter_rows(values_only=True))
    testa = [spazi(h) for h in righe[0]]
    libri, viste, conta = [], {}, {}
    for r in righe[1:]:
        g = dict(zip(testa, r))
        if not spazi(g.get("Titolo")): continue
        note = []
        isbn, n = isbn13(g.get("ISBN")); note += [n] if n else []
        t = titolo(g.get("Titolo"))
        a, n = autori(g.get("Autori")); note += n
        e, n = editore(g.get("Editore"), isbn); note += n
        an, n = anno(g.get("Data di pubblicazione"), isbn); note += n
        cat, gen, n = categoria(g.get("Categorie"), t); note += n
        trama = spazi(g.get("Trama"))
        if trama and len(trama) < 80: note.append("appunto del socio nel campo trama: «" + trama + "»"); trama = ""
        k = isbn or chiave(t, a)
        if k in viste: note.append("stesso " + ("ISBN" if isbn else "titolo e autore") + " di un'altra riga: doppione o altro volume?")
        viste[k] = 1
        libri.append([isbn, t, a, e, an, cat, gen, trama, o.proprietario, o.dove if o.proprietario else "", "; ".join(note)])
        for x in note: conta[x.split(":")[0].split(" (")[0]] = conta.get(x.split(":")[0].split(" (")[0], 0) + 1

    wb = openpyxl.Workbook(); sh = wb.active; sh.title = "Importa libri"
    sh.append(COLONNE)
    for l in libri: sh.append(l)
    for c in sh["A"]: c.number_format = "@"
    for col, w in zip("ABCDEFGHIJK", [16, 50, 32, 24, 7, 24, 20, 30, 16, 12, 70]): sh.column_dimensions[col].width = w
    sh.freeze_panes = "A2"
    wb.save(o.uscita)

    print(len(libri), "libri →", o.uscita)
    print("  con ISBN:", sum(1 for l in libri if l[0]), "· senza:", sum(1 for l in libri if not l[0]))
    for c in sorted(set(l[5] for l in libri)): print("  " + (c or "(senza categoria)") + ":", sum(1 for l in libri if l[5] == c))
    print("  righe con qualcosa da controllare:", sum(1 for l in libri if l[10]))
    for k, v in sorted(conta.items(), key=lambda x: -x[1]): print("    " + str(v).rjust(3) + "  " + k)

if __name__ == "__main__":
    sys.exit(main())
