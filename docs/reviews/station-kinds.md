# Review - Arten von Stationen (feat/station-kinds) - Runde 1

Wertung: 7.5 / 10 - nicht bestanden

## Spec

Modell: Codex gpt-6.1-sol (high)
Wertung: 7.5 / 10

Migration, Schema, UI und MCP sind vorhanden, Branch und Commits stimmen, `npm run check` ist grün. Mehrere Regeln sind
aber nur teilweise oder mit nicht vereinbarten Ausnahmen umgesetzt, und einige Tests sichern genau diese Abweichungen ab.

- Endzeit: Wird der Start einer Transit-Station hinter die verborgene Endzeit gelegt, löscht der Server sie ungefragt
  (`routes/trips.ts`, MCP lässt es zu). Vereinbart war: „wird nicht gelöscht, nur ausgeblendet“.
- Kalender: Das 15-Minuten-Fenster für Transit-Stationen ist eine erfundene Dauer, beschlossen war „nur eine Zeit“.
- Highlight-Stern fehlt im Markerbild: Er steht nur im Titel, und KML nutzt für alle Arten dasselbe Pinbild.
- Transit-Karte: Der eigene Fotostreifen bleibt sichtbar; „ohne Foto“ gilt nur für das Google-Bild.
- Druck: Notizen einer Transit-Station brechen die eine Zeile.
- Statistik: „Highlights“ ist nur ein Zusatztext bei mehr als null, keine eigene Kennzahl.
- Tests: Der Kartentest akzeptiert den Stern im Titel, der Kartentest im Reiseplan läuft ohne Fotobibliothek.

## Standards

Modell: Opus 5.5 (high)
Wertung: 8.2 / 10

Keine dokumentierte Regel ist verletzt; Regeln liegen in `shared`, `Marker` ist zentral. Die neuen Helfer werden aber nur
halb genutzt: dieselbe Transit-Abfrage und dieselbe Highlight-Darstellung stehen verstreut in elf Dateien.

- Mögliche Repeated Switches: `placeKind === 'transit'` von Hand neben `isTransit` (stats, ics, MCP, Zeitstrahl, Etappen,
  geteilter Plan, Druck, Karten).
- Mögliches Duplicated Code: „zählt als Ort“ viermal; Highlight-Stern und Plaketten dreimal; `★ ${name}` dreimal; der
  Weg-Absatz im Druck doppelt, `timeLabel` baut `stayLabel` nach.
- Mögliches Mysterious Name: `stationsOf`/`stations` meinen gerade die Orte ohne Transit-Stationen.
- Kommentar zu `PLACE_KIND_LABELS` stimmt nicht; `PlaceCard` mit rund zehn neuen Verzweigungen; die Route ändert die
  geparste Eingabe; Tests prüfen Tailwind-Klassen; der alte Kartentest nutzt `renderCard` nicht; Importreihenfolge.

## Weg zu 8.5 oder höher

- Spec: verborgene Endzeit nie stillschweigend löschen; Kalender ohne erfundene Dauer.
- Spec: Stern sichtbar im Marker und als eigenes KML-Symbol; Fotostreifen bei Transit ausblenden; Druckzeile begrenzen;
  eigene Kennzahl „Highlights“; Tests dafür.
- Standards: `isTransit` überall, auch für eine bloße Art; `countsAsPlace` in `shared`; `HighlightStar`,
  `PlaceKindBadge` und Kartenstil je Art in `placeKinds.tsx`; Namen und Kommentar berichtigen; Weg-Absatz im Druck
  herausziehen; Tests auf `renderCard` und `data-*` umstellen.

# Review - Arten von Stationen (feat/station-kinds) - Runde 2

Wertung: 8.0 / 10 - nicht bestanden

## Spec

Modell: Codex gpt-6.1-sol (high)
Wertung: 8.0 / 10

Die Punkte aus Runde 1 sind behoben: Die verborgene Endzeit bleibt beim Verschieben der Zeit erhalten. Stern und
KML-Symbol, Fotostreifen, Druckzeile und die Kennzahl „Highlights“ stimmen. Neu aufgefallen sind zwei Fehler.

- „Entfernen“ an der Zeit einer Transit-Station schickt `{ startTime: null, endTime: null }`, und die API nimmt das an.
  Damit ist die verborgene Endzeit doch gelöscht (`ItemCards.tsx`, `routes/trips.ts`).
- Kalender: Transit bekommt `DTEND = DTSTART`. Nach RFC 5545 muss ein Ende nach dem Start liegen; ein Zeitpunkt hat
  kein `DTEND`. Der Test bestätigt die Gleichheit.

## Standards

Modell: Opus 5.5 (high)
Wertung: 8.8 / 10

Die Punkte aus Runde 1 sind erledigt: `isTransit`, `countsAsPlace`, `stayLabel` und `markedName` liegen in `shared`, die
Darstellung je Art in `placeKinds.tsx`. Übrig sind Kleinigkeiten ohne Risiko.

- `kindIcon` in `kml.ts` als verschachtelter Ternärausdruck statt Tabelle je Art.
- `kind === 'highlight' && <HighlightStar …/>` dreimal; im geteilten Link fehlt der Text „Highlight“ für Screenreader.
- `notes.trim().split(/\r?\n/)[0]` zweimal; „Umstieg“ zweimal von Hand.
- `comesBack` sagt wenig; MCP prüft die Transit-Regel der Route nach; `as never` im Test.

## Weg zu 8.5 oder höher

- Spec: „Entfernen“ nimmt bei Transit nur die Zeit; die API lehnt jede Endzeit für Transit ab, auch `null`; Test.
- Spec: Transit im Kalender ohne `DTEND`; Test auf die tatsächliche ICS-Ausgabe.
- Spec: Regressionstests für den Transit-Druck und eine Transit-Zeit hinter der Endzeit über MCP.
- Standards (umgesetzt in 40034ea): Art als Text („Highlight“ / „Umstieg“) im geteilten Link; `HighlightStar` nimmt die
  Art; `firstLine` in `shared`; `TRANSIT_BADGE`; KML-Symbole als Tabelle; `becomesOrdinary`.

# Review - Arten von Stationen (feat/station-kinds) - Runde 3

Wertung: 8.8 / 10 - bestanden

## Spec

Modell: Codex gpt-6.1-sol (high)
Wertung: 9.0 / 10

Alle Abnahmekriterien sind erfüllt, kein Funktionsblocker, kein Scope Creep. „Entfernen“ nimmt bei Transit nur die
Startzeit, die API lehnt auch `endTime: null` ab, der Kalender schreibt für Transit kein `DTEND`, und Tests prüfen das.
`highlight: true` in visited-places erfüllt den Zweck, ohne das bestehende `kind` umzudeuten.

- Der Marker beim Ziehen einer Plankarte zeigte jede Art als normale Station (`PlanBoard.tsx`).
- Der MCP-Test prüfte nach der Transit-Zeit hinter der Endzeit nur den Erfolg, nicht die gespeicherte Endzeit.

Beides ist in be15b56 behoben.

## Standards

Modell: Opus 5.5 (high), aus Runde 2
Wertung: 8.8 / 10

Seit Runde 2 nur Änderungen, die ihre Punkte umsetzen (40034ea), und die Spec-Korrekturen (1b8104f, be15b56); kein
neuer Lauf.

## Weg zu 8.5 oder höher

- keine Punkte offen
