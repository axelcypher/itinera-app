# Review - Startseiten-Zeitleiste, Leiste, Statistikmodus, Restaurants (feat/home-timeline-restaurants) - Runde 1

Wertung: 8.3 / 10 - nicht bestanden

## Spec

Modell: Opus 5.5 (high)
Wertung: 8.8 / 10

Alle vier Wünsche und die Entscheidungen auf Rückfrage sind umgesetzt: umschaltbare Startseite mit Zeitleiste als
Standard, Leiste mit Reiseplan am Ende, Statistikmodus der Karte über die Statistik-Seite, Restaurant-Markierung mit
Matrix, Mittelwertregel, MCP und öffentlichem Link ohne Bewertung. Abzüge für eine abweichende Beschriftung und zwei
Randfälle der Zeitleiste.

- Beschriftung: sichtbar steht „Essen Ø 3,5“, vereinbart war „Ø aus dem Essen“ (nur im aria-label).
- „Letzte“ vergangene Reise: sortiert nach `startDate`, bei verschachtelten Reisen zeigt sie die zuletzt begonnene statt
  der zuletzt beendeten.
- Mehrere laufende Reisen bekommen je ein „Heute“-Schild, die Linienfarbe wechselt aber nur an der ersten.
- Die Matrix fehlt, wenn nur eine eigene Gesamtbewertung da ist (Bedingung ohne `item.rating`).
- Mehrumfang, unkritisch: `myRatingFromFood` im MCP, Überschrift „Meine Reisen“, `restaurant` im öffentlichen Link.
- Testlücke: das optimistische Zusammenführen einzelner Kriterien.

## Standards

Modell: Opus 5.5 (high)
Wertung: 8.3 / 10

Die neuen Regeln liegen in `shared`, Kommentare, Namen und Tests passen zum Umfeld, die README ist nachgezogen. Zwei
Regeln, die Server und Web brauchen, stehen aber doch wieder von Hand daneben, und die Zeitleiste verzweigt mehrfach mit
Ternärketten je Art.

- „Ist ein Kriterium bewertet?“ dreimal von Hand (Karte, Route, MCP); „Sterne kommen aus dem Essen“ doppelt (MCP,
  `MyRating`).
- Mögliche Repeated Switches: `stop.kind`-Ternärketten beim Rendern, in `stopKey` und im Test; `side === 'past'` zweimal
  in `FoldStop`.
- Mögliches Duplicated Code: `HomePage` teilt nach `endDate < today()` statt über `tripWhen`; die Transit-Bedingung beim
  Anlegen zweimal; `rules.test.ts` baut `NO_FOOD_RATING` nach.
- Mögliches Mysterious Name: `rating`/`dayCome` in `PlaceCard`, `of` und das gecurryte `trip` in `stops.ts`; „Zeitleiste“
  neben „Zeitstrahl“ ohne Hinweis.
- Mögliches Middle Man: `useMapStats` gibt `open` nur zurück. Der Knopf „Essen bewerten“ gehört nach `restaurants.tsx`.

## Weg zu 8.5 oder höher

- Spec: sichtbar „Ø 3,5 aus dem Essen“; vergangene Reisen nach `endDate` falten (Test für verschachtelte Reisen);
  „Heute“-Schild nur an der Reise bei `todayIndex`; Matrix auch bei eigener Gesamtbewertung; Test fürs optimistische
  Zusammenführen der Kriterien.
- Standards: `hasFoodRating` und `ratingFromFood` in `shared` und überall nutzen; `HomePage` über `tripWhen`; Stops mit
  `key` und einer Verzweigung je Art, Wörter der Falte als Tabelle; klarere Namen; Knopf nach `restaurants.tsx`; Transit-
  Bedingung einmal; `NO_FOOD_RATING` im Test; Kamera-Übernahme beim Zeichnen auf der Statistikseite testen.

# Review - Startseiten-Zeitleiste, Leiste, Statistikmodus, Restaurants (feat/home-timeline-restaurants) - Runde 2

Wertung: 8.9 / 10 - bestanden

## Spec

Modell: Opus 5.5 (high)
Wertung: 9.3 / 10

Alle Punkte aus Runde 1 sind behoben und durch Tests abgesichert: sichtbare Beschriftung „Ø … aus dem Essen“,
vergangene Reisen nach ihrem Ende gefaltet, das „Heute“-Schild nur an der Reise bei `todayIndex`, die Matrix auch bei
reiner Gesamtbewertung, das optimistische Zusammenführen der Kriterien. Server, MCP, Karte und Statistik nutzen dieselben
Regeln aus `shared`.

- Die bewusst behaltenen Punkte (`myRatingFromFood`, Überschrift „Meine Reisen“, `restaurant` im öffentlichen Link) sind
  begründet.
- Der Vorschlag „Essen bewerten“ erscheint wie vereinbart erst mit der Bewertungszeile, also ab dem Reisetag.

## Standards

Modell: Opus 5.5 (high)
Wertung: 8.9 / 10

Die Punkte aus Runde 1 mit Wirkung auf die Wartung sind erledigt: gemeinsame Regeln in `shared`, Stops mit `key` und
einer Verzweigung je Art, `FOLD_WORDS`, `patchedItem` herausgezogen und getestet, `useMapStats` ohne durchgereichtes
`open`. Übrig waren Kleinigkeiten ohne Risiko.

- `compact.ts` prüfte bewertete Kriterien noch selbst; `on` in `HomePage` sagte wenig; `RateFoodOffer` mit zweigeteilter
  Bedingung; dreistufiger Ternärausdruck in `MyRating`; ein Import außer der Reihe.

## Weg zu 8.5 oder höher

- Keine Punkte offen. Die Kleinigkeiten aus Standards sind danach nachgezogen (`hasFoodRating` in `compact.ts`,
  `todayDate`, `RateFoodOffer` bekommt den Eintrag, Beschriftung mit `if`, Importreihenfolge).

# Review - Zeitabstände der Zeitleiste, aufklappbare Statistik (feat/home-timeline-spacing) - Runde 1

Wertung: 8.8 / 10 - bestanden

## Spec

Modell: Opus 5.5 (high)
Wertung: 9.0 / 10

Beide Wünsche sind umgesetzt: Die Abstände folgen den Tagen logarithmisch zwischen Beschriftungsbreite und GAP_MAX
(1 / 7 / 30 / 90 / 365 Tage ≈ 176 / 212 / 274 / 335 / 420 px), der Umbruch über die Wende ist schlüssig; alle fünf
Statistik-Kategorien klappen zugänglich zu und merken sich das.

- Auf mittleren Breiten schrumpft die Skala auf die Zeilenlänge, ohne Hinweis im Kommentar.
- Kein Test, dass die gerenderte Zeitleiste verschieden lange Abstände verschieden weit zeigt.

## Standards

Modell: Opus 5.5 (high)
Wertung: 8.8 / 10

Keine dokumentierte Regel verletzt; `StatsSection` fasst zwei Überschriften-Varianten zusammen, die doppelte id ist
behoben, die README ist nachgezogen. Übrig sind Lesbarkeitsdetails.

- Zu langer Kommentar in `HomeTimeline`; `edge(r)` wegen des Zählers `row`; `map` mit Nebenwirkung; `gapWeight` gehört
  zur Zeit, nicht zur Geometrie; „Tage zwischen zwei Daten“ zweimal von Hand; doppelter Verbergemechanismus und
  unkommentierter Wrapper in der Statistik.

## Weg zu 8.5 oder höher

- Keine Punkte offen. Danach nachgezogen: Kommentar umbrochen, `currentRow` und Schleife, `gapWeight` neben `gapDays`,
  `daysBetween` in `shared`, Kommentare in der Statistik, Hinweis auf die gestauchte Skala, Render-Test der Abstände.

# Review - Filteransicht, Detailpanel, Fotos vergrößern (feat/plan-filter-place-panel) - Runde 1

Wertung: 8.4 / 10 - nicht bestanden

## Spec

Modell: Opus 5.5 (high)
Wertung: 8.8 / 10

Filteransicht (vier Chips mit ODER, Lücken je Tag, Zählung mit Sprung, Karte zeigt dasselbe), Vergrößern der
Google-Fotos und das Panel von rechts mit Ein- und Ausklapppfeil sind umgesetzt und getestet.

- Escape klappt nur mit Fokus im Panel ein.
- Auf schmalen Bildschirmen liegt das Panel über der Liste; über der Statistik bleibt es stehen.
- Das Panel folgt jeder Auswahl, auch Marker-Klicks (so vereinbart, zu beobachten).

## Standards

Modell: Opus 5.5 (high)
Wertung: 8.4 / 10

Keine dokumentierte Regel verletzt; `usePhotoSteps`, `StepButtons` und `PhotoCredit` bündeln Vorhandenes. Dafür neue
Kopien: Ortsnummern (dreimal), Etappenkopf, Foto mit Knopf, Google-Sterne; `PlaceDetailsPanel` war nur noch Inhalt.

## Weg zu 8.5 oder höher

- Spec: Escape dokumentweit; Panel nicht über der Statistik; Verhalten auf dem Handy nennen.
- Standards: `placeNumbers`; `StageSection` teilen; `GoogleDetails`, `hasPlace`; `PhotoButton` und `GoogleRating`;
  Konstanten und Importe ordnen.

# Review - Filteransicht, Detailpanel, Fotos vergrößern (feat/plan-filter-place-panel) - Runde 2

Wertung: 8.9 / 10 - bestanden

## Spec

Modell: Opus 5.5 (high)
Wertung: 9.3 / 10

Escape wirkt dokumentweit (außer in Feldern, Menüs und Dialogen), das Panel bleibt der Statistik fern, das Verhalten auf
dem Handy steht in der README; das Refactoring ändert kein Verhalten. Ein Lauf traf einen Zwischenstand im
Arbeitsverzeichnis; nach dem Commit ist `npm run check` grün.

## Standards

Modell: Opus 5.5 (high)
Wertung: 8.9 / 10

Die Punkte aus Runde 1 sind erledigt. Übrig: `Day`/`isDay` kamen aus einer Komponente, Kommentar zu `escapeTaken`,
Ortsnummern auch für Listen berechnet; eine Tabelle je Ansicht bleibt optional.

## Weg zu 8.5 oder höher

- Keine Punkte offen. Danach nachgezogen: `Day`/`isDay` nach `lib/sections.ts`, Kommentar, Nummern nur für Tage.

# Review - Wetter vergangener Reisetage und Wetterstatistik (feat/plan-filter-place-panel) - Runde 1

Wertung: 8.3 / 10 - nicht bestanden

## Spec

Modell: Opus 5.5 (high)
Wertung: 9.0 / 10

Wetter vergangener Tage wird einmal geholt, in SQLite (und damit in den Backups) gehalten, vorläufige Werte werden durch
Messwerte ersetzt; die Statistik hat eine eigene Kategorie „Wetter“, dazu der Chip an den Tagesköpfen.

- Ein Ort je Tag (Reisetage) nicht in der README; `prune` nur mit Wetterdienst; Chip nur einzeln getestet; `GET /weather`
  wartet auf bis zu 8 Anfragen.

## Standards

Modell: Opus 5.5 (high)
Wertung: 8.3 / 10

Server, Shared und Web sauber getrennt, Provider hinter einer Schnittstelle. Aber die Regel „vergangene Tage“ im Web
nachgebaut (mit anderem Zeitzonen-Fallback), Formatierer außerhalb von `lib/format.ts`, Temperaturspanne und Leer-Kasten
mehrfach, Ternärkette, Wetter je `SectionBlock` geholt, `DayWeather['source']` an fünf Stellen.

## Weg zu 8.5 oder höher

- Spec: README, `prune` ohne Wetterdienst, Integrationstest für den Chip.
- Standards: `pastDays`/`tripToday` in `shared`; Formatierer nach `lib/format.ts`; `tempRange`, `weatherWords`,
  `EmptyNote`; Wetter einmal im `PlanBoard`; `WeatherSource`.

# Review - Wetter vergangener Reisetage und Wetterstatistik (feat/plan-filter-place-panel) - Runde 2

Wertung: 8.9 / 10 - bestanden

## Spec

Modell: Opus 5.5 (high)
Wertung: 9.4 / 10

Die Punkte aus Runde 1 sind behoben und getestet; Server und Browser zählen vergangene Tage nach derselben Regel.
`GET /weather` wartet weiter auf bis zu 8 Anfragen (begründet, das Housekeeping holt den Rest).

## Standards

Modell: Opus 5.5 (high)
Wertung: 8.9 / 10

Die Punkte aus Runde 1 sind erledigt. Übrig: `Day`/`isDay` doppelt zu `shared`, zwei Helfer für „heute“, eine
untypisierte Inhaltsvariable, Formatierer ohne Doc-Kommentar.

## Weg zu 8.5 oder höher

- Keine Punkte offen. Danach nachgezogen: `Day`/`isDay` in `shared`, Doc-Kommentare zu den Helfern für „heute“ und den
  Formatierern, `WeatherBody` mit frühen Returns.
