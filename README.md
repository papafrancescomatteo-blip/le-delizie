# Delizie s.n.c. – negozio online

Sito del negozio di Via dei Banchi Vecchi 33/34, Roma, con area amministrativa.
Node.js + Express, pagine generate dal server, database PostgreSQL.

## Avvio in locale

1. `npm install`
2. Copia `.env.example` in `.env` e imposta `ADMIN_EMAIL` e `ADMIN_PASSWORD` (almeno 12 caratteri)
3. `npm start`, poi apri <http://localhost:3000>

Senza `DATABASE_URL` si usa un database incorporato nella cartella `.data`. Test: `npm test`.

## Pubblicazione su Render

1. Render → **New → Blueprint** → scegli questa repo (legge `render.yaml`)
2. Inserisci `ADMIN_EMAIL` quando richiesto
3. La password iniziale è in **Environment → ADMIN_PASSWORD**: entra in `/admin` e cambiala da **Password**

`ADMIN_EMAIL` e `ADMIN_PASSWORD` servono solo a creare il primo amministratore.
Il database gratuito di Render ha una scadenza: per il sito vero scegli un piano a pagamento.

## Area amministrativa (`/admin`)

- **Prodotti, scheda Catalogazione**: assegna o toglie categorie, mostra/nasconde, mette in evidenza più prodotti insieme
- **Prodotti**: scheda completa con foto, codice, EAN, marca, formato, giacenza
- **Prodotti, scheda Prezzi e IVA**: prezzo, offerta e IVA modificabili in elenco
- **Categorie**: categorie e sottocategorie, ordine nel menu
- **Ordini**: stato, pagamento ricevuto, tracciamento, annullamento (rimette gli articoli in giacenza)
- **Spedizioni**: costi, soglia gratuita, province servite o escluse, ritiro in negozio
- **Pagamenti**: bonifico (IBAN), contrassegno, pagamento in negozio, apertura degli ordini online
- **Carrelli lasciati**: carrelli non ancora diventati ordini
- **Clienti**, **Messaggi**, **Password** (cambio password)

Le foto caricate stanno nel database, quindi restano dopo ogni nuova pubblicazione.

## Non ancora attivo

- Pagamento con carta
- Invio email: conferma d’ordine, recupero password e avvisi per ordini e messaggi
