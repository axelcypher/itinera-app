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

# Review 15 - Besuchte Orte und Nur-Lese-Tokens (axelcypher/website#15) - Runde 2

Wertung: 9.0 / 10 - bestanden

## Spec

Modell: Codex Sol 5.1 (high)
Wertung: 9.5 / 10

Der Diff erfüllt den Itinera-Auftrag ohne fehlende Anforderung, Vertragsabweichung oder Scope-Erweiterung. Die Korrektur
aus Runde 1 ist umgesetzt und durch einen Regressionstest abgesichert. Die Auslegungen (Tagesende in der Zeitzone der
Reise, UTC ohne Zone, `message` neben `detail`, Rundung auf der Website) hält der Reviewer für richtig.

- Optional: fremde und datumlose Unterkünfte ausdrücklich im Endpunkt-Test ausschließen.
- Optional: einen Schreibversuch mit Nur-Lese-Token und gleichzeitig gültigem Sitzungscookie prüfen.

## Standards

Modell: Opus 5.5 (high)
Wertung: 9.0 / 10

Keine dokumentierte Regel verletzt; alle Punkte aus Runde 1 sauber behoben. Es bleiben Lesbarkeitspunkte ohne
funktionales Risiko.

- Mögliche Duplicated Code: der MCP-Inject-Helfer in `tokens.test.ts` ist die dritte Kopie (neben `mcp.test.ts` und
  `stages.test.ts`).
- Mögliche Data Clumps: `ResolvedApiToken` wird wieder in `request.user` und `request.readOnlyToken` aufgeteilt.
- README nennt bei den Fehlern nur `error` und `detail`, nicht `message`.
- „Nur lesen“ bleibt nach dem Erstellen angehakt.

## Weg zu 8.5 oder höher

Keine Punkte offen. Nachgezogen: beide optionalen Tests der Spec, die README-Zeile zu den Fehlern und das Zurücksetzen von
„Nur lesen“ nach dem Erstellen. Bewusst gelassen: den MCP-Test-Helfer zusammenzuführen (betrifft fremde Testdateien) und
die getrennten Request-Felder (`user` bleibt für alle Routen gleich, die Nur-Lese-Angabe brauchen nur Guard und MCP).
