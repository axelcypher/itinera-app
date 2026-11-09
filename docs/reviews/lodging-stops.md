# Review - Unterkunft als Zwischenstopp (feat/lodging-stops) - Runde 1

Wertung: 7.8 / 10 - nicht bestanden

## Spec

Modell: Opus 5.5 (high)
Wertung: 7.8 / 10

Im Normalfall erfüllt: Anlegen über Bett-Knopf und „Danach Halt“, Optimierer mit festen Stopps, Nachziehen und Loslösen
mit der Buchung, MCP-Tool, Ausschluss aus Nummern, Zählern, Link, KML und besuchten Orten, gut getestet. An drei Stellen
bricht die Änderung aber ihre eigene Regel „nur an Tagen, keine Station“, und der Timeline-Import verfälscht die
Statistik.

- Verkürzte Reise: `syncDays` schiebt Stopps entfallener Tage in die erste Liste; danach scheitert jede Umsortierung
  dieser Liste an `fitsSection`.
- Drag-and-drop: `moveAcross` prüft nur `sectionAccepts`, ein Stopp lässt sich in eine Liste ziehen (400, Toast,
  Zurückspringen).
- Präsentation: `present/slides.ts` zählt Stopps mit, die Orte danach tragen eine Nummer zu viel.
- `routes/activity.ts` `matchVisit` ordnet Hotel-Aufenthalte über die `placeId` dem Stopp zu statt `atLodging`.
- Unterkunftsstrecken zu einem Stopp am Anfang/Ende tragen den Google-Namen statt den der Unterkunft.
- Klein: der Server erlaubt jede Unterkunft der Reise; der Typwechsel weg von „Unterkunft“ ist ungetestet.

## Standards

Modell: Opus 5.5 (high)
Wertung: 8.3 / 10

Regeln in `shared`, Kommentarstil, README und Tests passen. Aber die Anlege-Route schreibt `fitsSection` von Hand nach,
ein Menüblock ist aus `PlaceCard` kopiert, `shownPlace` erzwingt sieben gleiche Spreads, und einige Namen kollidieren mit
dem bestehenden Vokabular.

- `routes/trips.ts`: `input.type === 'lodging' ? section.type !== 'day' : !sectionAccepts(...)` statt `fitsSection`.
- `LodgingStopCard`: „Auf der Karte zeigen/ausblenden“ und „Entfernen“ wörtlich aus `PlaceCard` kopiert.
- `shownPlace` braucht `{ ...item, place: item.place }` an sieben Stellen; `reservations.find(... lodgingId)` dreimal.
- Namen: `type: 'lodging'` im Anlegen (wie der Reservierungstyp), „Stop“ neben `LegStop`/`lodgingStop`, `only`,
  `moveLodgingStops` (löst auch ab); „Halt“ neben „Zwischenstopp“ (und „Halt“ meint in `TransitRides` den Bahnhalt).
- `TripMap`: `!item.place || isLodgingStop(item)` statt `!isStation(item)`.
- Doku von `Item.lodgingId` und `shownPlace` passt nicht zu allen Fällen; `listTrips` spiegelt `isStation` ohne Verweis;
  `return void run.push(index)` ist im Repo fremd.

## Weg zu 8.5 oder höher

- Spec: `syncDays` löst Stopps beim Verschieben in die Liste (Test); `moveAcross` über `fitsSection` (Test); Nummern
  der Präsentation über `placeNumbers` (Test); `matchVisit` nur über Stationen; Unterkunftsstrecken unter dem Namen der
  Unterkunft; Typwechsel testen.
- Standards: Anlege-Route über `fitsSection`; Menü-Helfer für Karte und Entfernen; `shownPlace` ohne Spreads und ein
  geteiltes `stopLodging`; `type: 'lodgingStop'`, `first`, `syncLodgingStops`, ein Begriff „Zwischenstopp“ als
  Konstante; Doku angleichen; `TripMap` über `isStation`.

# Review - Unterkunft als Zwischenstopp (feat/lodging-stops) - Runde 2

Wertung: 9.0 / 10 - bestanden

## Spec

Modell: Opus 5.5 (high)
Wertung: 9.0 / 10

Alle fünf Befunde aus Runde 1 sind behoben und je mit einem Test abgesichert (verkürzte Reise, Drag-and-drop,
Präsentation, Timeline-Import, Namen der Unterkunftsstrecken); der Typwechsel ist getestet. Dass die API jede Unterkunft
der Reise annimmt, ist begründet (Buchungsdaten können sich verschieben). Neue Fehler keine.

- MCP `get_trip` zeigte einen Stopp unter seinem Google-Namen, uneinheitlich zu `get_day_route`.
- Zieht die Unterkunft um, blieben gemerkte Wahlen der Unterkunftsstrecken (`start_leg_*`/`end_leg_*`) mit einem Stopp
  als Ende stehen (wirkungslos, aber nicht vergessen).
- „Danach Zwischenstopp“ braucht zwei Requests; scheitert das Umsortieren, bleibt der Stopp am Tagesende (mit Toast).

## Standards

Modell: Opus 5.5 (high)
Wertung: 9.0 / 10

Alle Befunde aus Runde 1 sind behoben; die Regeln aus `shared` greifen jetzt auch in `moveAcross`, `slides.ts` und
`activity.ts`. Übrig: Lesbarkeits-Kleinigkeiten.

- `routes/trips.ts`: `created` für noch nicht Angelegtes, überflüssiger Typtest in der Endzeit-Prüfung.
- `mapMenuItem` liest sich wie „mappe“; Argumentreihenfolge anders als bei `removeMenuItem`; ein Import unsortiert.
- Fix-Commit bündelt Fehlerbehebung und Aufräumen.

## Weg zu 8.5 oder höher

- Keine Punkte offen. Danach nachgezogen: `toCreate` und kürzere Endzeit-Prüfung, `mapVisibilityMenuItem(actions,
  item)`, Import sortiert (eigener `refactor`-Commit); MCP benennt Stopps über `shownPlace`, und ein Umzug der Unterkunft
  vergisst auch die Wahlen der Unterkunftsstrecken mit einem Stopp als Ende (eigener `fix`-Commit, getestet).
