# Review 15 - Besuchte Orte und Nur-Lese-Tokens (axelcypher/website#15) - Runde 1

Wertung: 8.2 / 10 - nicht bestanden

## Spec

Modell: Codex Sol 5.1 (high)
Wertung: 8.2 / 10

Endpunkt, `TOKEN_ROUTES`, Migration 21 und die UI-Option sind umgesetzt. Die Nur-Lese-Grenze schützt API-Schreibzugriffe
und direkte Aufrufe schreibender MCP-Werkzeuge, und die Tests sind aussagekräftig. Ein Unterkunfts-Grenzfall fehlt, bei
dem die Umsetzung den Vertrag zusätzlich einschränkt.

- [P2] Unterkünfte werden bis zum Folgetag ausgefiltert, obwohl das niemand verlangt hat. Der Vertrag sagt „lodging:
  Unterkunfts-Reservierungen mit Ort, Datum = Check-in-Tag“; „vergangener Tage“ gilt ausdrücklich nur für `place`.
- Die Zeitzone der Reise für „vergangene Tage“ und `message` neben `detail` hält der Reviewer für richtig bzw. kompatibel.

## Standards

Modell: Opus 5.5 (high)
Wertung: 8.9 / 10

Kein Verstoß gegen dokumentierte Regeln: Migration angehängt und getestet, Kommentare aktuell, README nachgezogen. Es
bleiben kleine Lesbarkeitsmängel ohne funktionales Risiko.

- Mögliche Speculative Generality: der ungenutzte Parameter `now` in `visitedPlaces`.
- Mögliche Mysterious Names: `Row`, `todays` und `dates` (zählt in Wirklichkeit nur).
- Mögliche Duplicated Code: `read_only === 1` steht zweimal in `tokens.ts`.
- Boolesches Flag-Argument `create(userId, name, readOnly)`; ein Options-Objekt ist an der Aufrufstelle klarer.
- `safeParse` statt `parse` ohne Begründung; Fehlerkörper mit `detail` ohne Typ.
- MCP-Instructions besser per `join('\n\n')` zusammensetzen.

## Weg zu 8.5 oder höher

- Spec: den Vergangenheitsfilter auf `place` begrenzen, die Doku anpassen und einen Test für eine Unterkunft mit heutigem
  Check-in neben einem heute geplanten Ort ergänzen.
- Standards: `now` entfernen, Namen schärfen, `read_only` an einer Stelle abbilden, `create` mit `CreateApiTokenInput`,
  `safeParse` kommentieren, den Fehlerkörper typisieren, `join` verwenden.

Alle Punkte umgesetzt in der Folge-Runde.
