# Review - Zeitstrahl-Ansicht (feat/trip-timeline) - Runde 1

Wertung: 7.8 / 10 - nicht bestanden

## Spec

Modell: Codex gpt-6.1-sol (medium)
Wertung: 8.0 / 10

Die Kernansicht erfüllt die Spezifikation weitgehend: Umschalter links und in der Kopfzeile, senkrechte Darstellung,
`TripDetail`, `routeQueryOptions`, `sectionColor`, Wege samt ÖPNV-Linien und der Reservierungsdialog. Ein Klick auf einen
Ort schwenkt die Karte aber nicht zuverlässig hin, und einige Grenzfälle sind nicht direkt getestet.

- Kartenschwenk bei Tagesfilter: Nach „Nur Tag 1 auf der Karte“ wird ein Ort von Tag 2 zwar ausgewählt, `TripMap`
  sucht ihn aber nur unter den gefilterten Orten und schwenkt nicht hin.
- Bei einer Unterkunft mit Check-in und Check-out am selben Tag fehlt die Endzeit.
- Direkte UI-Tests fehlen für leere Tage, Umzugstage ohne Orte und Reservierungen über Mitternacht.
- Die Linie ist nicht über die Tagesüberschriften hinweg durchgehend. Geklärt in Runde 2: „durchgehend“ meint die
  Zeitachse ohne Stundenraster.

## Standards

Modell: Opus 5.5 (high)
Wertung: 7.8 / 10

Die dokumentierten Standards sind eingehalten. Das Hauptproblem ist kopierte statt geteilter Logik: Die
Leg-Beschriftung wich bei von Hand eingetragenen Zeiten schon sichtbar vom Reiseplan ab.

- Mögliche Duplicated Code: Die Leg-Beschriftung (`isFlightEstimate`, `fallbackLabel`, „ca.“-Regeln) stand neben
  `TravelLeg` ein drittes Mal da. Dazu kamen `Dot`, die drei Kopfzeilen-Knöpfe und die `reservation`-Factory der Tests.
- Mögliche Mysterious Name: `timelineDay`/`TimelineEntry` neben `dayTimeline`, dazu `entry.entry`, `about` und `how`.
- Fehlende JSDoc an `DayTimeline` und `TimelineDay`. Die `calc`-Rechnung für die Tageslinie war nicht begründet.

## Weg zu 8.5 oder höher

- Standards: Leg-Beschriftung als `legSummary` in travel.tsx teilen und auch in `TravelLeg` nutzen.
- Standards: `Dot` wiederverwenden und eine `ViewToggle`-Komponente einführen.
- Standards: Die Namen von `dayTimeline` abgrenzen, JSDoc ergänzen, die Factory in die Fixtures verschieben.
- Spec: Bei der Ortsauswahl den Kartenfilter nachführen.
- Spec: Die Endzeit eines Tageszimmers zeigen.
- Spec: Die Grenzfälle testen.

# Review - Zeitstrahl-Ansicht (feat/trip-timeline) - Runde 2

Wertung: 8.8 / 10 - bestanden

## Spec

Modell: Codex gpt-6.1-sol (medium)
Wertung: 9.0 / 10

Aus Runde 1 ist kein funktionaler Pflichtpunkt mehr offen. Der Kartenfilter folgt dem gewählten Ort, und
Tageszimmer zeigen ihre Endzeit. Die Grenzfälle sind getestet: Mitternachtsflug, Umzugstag ohne Orte, leerer Tag,
ÖPNV-Linien und Routenfehler.

- Klein: Der Test prüft den UI-Zustand nach dem Filterwechsel, aber nicht den `panTo`-Aufruf der Karte.
- `npm run check` konnte der Reviewer im schreibgeschützten Sandbox nur teilweise nachvollziehen. Lokal ist der
  Lauf auf HEAD grün: Prettier, ESLint, TypeScript sowie 83 + 348 + 380 Tests.

## Standards

Modell: Opus 5.5 (high)
Wertung: 8.8 / 10

Alle Hauptpunkte aus Runde 1 sind behoben. Die Leg-Beschriftung ist geteilt, und die Abweichung bei manuellen Legs ist
weg. Dazu kommen `ViewToggle`, getrennte Namen, `RAIL_LEFT` mit Begründung, JSDoc und die Factory in den Fixtures.
PrintPage `legLine` bleibt bewusst eigen, weil der Druck absichtlich anders formuliert. Bewertet wurde Stand `9fdd617`.
Der Fix-Commit danach ändert nur `TimelineView.tsx`, die Tests und zwei Kommentare.

- Erledigt: JSDoc von `LegSummary` (Planer und Zeitstrahl statt „every view“) und Halbsatz zum umgebauten Segment in
  `TravelLeg`.
- Optional offen: Die `legSummary`-Tests stehen im Zeitstrahl-Test statt neben den übrigen Leg-Tests. `standIn`
  könnte mit in `LegSummary` wandern.

## Weg zu 8.5 oder höher

- keine Punkte offen
