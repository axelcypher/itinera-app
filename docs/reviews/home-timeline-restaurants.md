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
