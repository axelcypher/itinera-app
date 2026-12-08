# Itinera

Persönlicher Reiseplaner im Stil von [Wanderlog](https://wanderlog.com): Reise anlegen, Orte über Google sammeln,
Tage per Drag & Drop planen, Fahrzeiten und Routen auf der Karte sehen, Reservierungen, Anhänge und Budget an einem Ort.

## Funktionen

| Bereich | Was es kann |
| --- | --- |
| **Reisen** | Reiseziel per Google-Suche, Zeitraum (bis 90 Tage), Titelbild vom Ziel – oder selbst gewählt: ein Google-Foto der Orte, ein Foto aus dem Immich-Album oder ein eigenes Bild (im Browser verkleinert, Bildausschnitt wählbar). Startseite umschaltbar: **Zeitleiste** (alle Reisen auf einer Schlangenlinie quer über die Seite, so weit auseinander wie die Zeit dazwischen – logarithmisch und begrenzt, nie enger als eine Beschriftung, ab einem Jahr nicht weiter –, Marker auf heute bzw. auf der laufenden Reise, „in 23 Tagen“/„vor 3 Monaten“; von den vergangenen Reisen nur die letzte, von den kommenden die nächsten drei, der Rest auf- und zuklappbar) oder **Karten** (anstehende/vergangene Reisen), die Wahl merkt sich der Browser |
| **Planer** | Listen („Orte zum Besuchen", eigene Listen), Checklisten, ein Abschnitt pro Tag mit Untertitel; **Etappen** („Neue Etappe ab hier“ im Menü eines Tages): aufeinanderfolgende Tage unter einem Namen (z. B. Tokio, Kyoto, Fuji) mit eigener Überschrift samt Zeitraum, Tagen und Orten, umbenennbar, zuklappbar, in der Navigation, im öffentlichen Link, in Druckansicht und Präsentation |
| **Zeitstrahl** | Die ganze Reise als senkrechte Zeitachse statt des Reiseplans (linke Leiste bzw. Knopf oben): Tage in ihren Farben unter ihren Etappen, Orte mit Uhrzeiten, Strecken dazwischen mit Verkehrsmittel, Dauer, Distanz und ÖPNV-Linien, Unterkünfte und Reservierungen (Flüge, Züge, …) in der Reihenfolge des Plans; Klick zeigt den Ort auf der Karte, Doppelklick oder der Plan-Knopf öffnet ihn im Reiseplan |
| **Filter** | Die Tage der Reise nur mit den Stationen bestimmter Art (linke Leiste bzw. Knopf oben): Restaurants, Highlights, normale Stationen, Transit-Stationen, auch kombiniert; Tage ohne Treffer sind markiert („Kein Restaurant“) und oben gezählt („an 5 von 7 Tagen“) mit Sprung zum Tag; die Karte zeigt solange nur diese Stationen (ohne Strecken), mit ihren Nummern aus dem Plan |
| **Orte** | Google-Autovervollständigung (am Ziel gewichtet); ein Klick auf den Namen öffnet die **Details** in einem Panel, das von rechts über die Karte fährt (Foto, Art, Tag und Uhrzeit, Google-Beschreibung, Fotos, Adresse, Öffnungszeiten des geplanten Wochentags, Website, Telefon, Preisniveau) – mit dem Pfeil am linken Rand (oder Escape) einklappbar, eingeklappt bleibt rechts der Pfeil zum Ausklappen, solange der Ort gewählt ist; auf dem Handy liegt es über der Liste, in der Statistik bleibt es weg; Google-Fotos (auch das Vorschaubild der Ortskarte) lassen sich vergrößern und durchblättern, mit Fotonachweis; Notizen, Uhrzeiten, eigene Sterne ab dem Tag des Besuchs; als **Restaurant** markierbar (unabhängig von Highlight/normal, nicht bei Transit-Stationen; bei Google-Orten zum Essen schlägt die Bewertungszeile „Essen bewerten“ vor) mit kleiner Bewertungsmatrix Geschmack, Service, Ambiente, Preis-Leistung – ohne eigene Gesamtsterne zählt deren Mittelwert (auch in Statistik und MCP) |
| **Drag & Drop** | Orte und Notizen innerhalb und zwischen Listen/Tagen verschieben (Maus und Tastatur, deutsche Screenreader-Ansagen), „Verschieben nach …"-Menü, „Nach Uhrzeit sortieren" |
| **Rückgängig** | Gelöschte Einträge verschwinden sofort und lassen sich per Toast wiederherstellen (serverseitig 24 h aufbewahrt) |
| **Routen** | Fahrzeit/Distanz zwischen aufeinanderfolgenden Orten (Google Routes API; Auto, zu Fuß, Rad, ÖPNV – pro Tag und pro Strecke wählbar), jede Strecke „In Google Maps öffnen“, Tagessumme. Wo die API keine Zeit kennt (z. B. ÖPNV in Japan: dann Auto-Route als Ersatz), lässt sich die Fahrzeit pro Strecke von Hand eintragen („manuell“, gilt, solange Folgeort und Verkehrsmittel gleich bleiben); Strecken ohne Route über 1000 km werden als Flug geschätzt. Jeder Tag beginnt und endet an der Unterkunft: Strecken von der Unterkunft der Nacht davor zum ersten Ort und vom letzten Ort zur Unterkunft der Nacht danach (am Umzugstag ohne Orte direkt von der einen zur anderen), mit eigenem Verkehrsmittel und eigener Fahrzeit, auf der Karte, in Tagessumme, Statistik und Druckansicht. Dazwischen lässt sich die Unterkunft als Zwischenstopp einplanen (Bett-Knopf neben der Suche, oder „Danach Zwischenstopp in der Unterkunft“ im Menü eines Ortes; am Umzugstag beide Unterkünfte zur Wahl): mit Zeit und Notiz, unter dem Namen der Unterkunft und an ihrem Ort (zieht mit, wenn sich der Ort der Buchung ändert); Strecken laufen hindurch, aber er ist keine Station (keine Nummer, Art, Bewertung, zählt nicht als Ort oder besucht, nicht im geteilten Link) |
| **Route optimieren** | Reihenfolge eines Tages verkürzen (Nearest Neighbour + 2-opt) zwischen den Unterkünften des Tages als festen Enden (ohne Unterkunft bleibt der erste Ort fix), wahlweise bleibt der letzte Ort fix; Notizen und Zwischenstopps in der Unterkunft behalten ihren Platz (die Orte davor und danach werden je für sich sortiert) |
| **Karte** | Google Maps, nummerierte Marker in Tagesfarben, Routenlinien, Tages- und Etappenfilter, Hover/Klick-Kopplung in beide Richtungen, Unterkünfte als eigene Marker, Google-POIs anklicken und direkt hinzufügen; **Statistikmodus**, solange links die Statistik offen ist: Heatmap, wo man am häufigsten war (Aufnahmeorte der Immich-Fotos, sonst die geplanten Orte; folgt dem Tages- und Etappenfilter), dazu Karten mit Reisetagen, Orten, Fotos, Strecke, Zeit unterwegs je Verkehrsmittel und Ausgaben (mit Etappenfilter nur für deren Tage, Ausgaben nach Datum) |
| **Entdecken** | Google-Empfehlungen am Ziel (Sehenswürdigkeiten, Restaurants, Cafés, Bars, Museen, Natur), mit einem Klick in Liste oder Tag |
| **Reservierungen** | Flug, Unterkunft, Mietwagen, Restaurant, Zug/Bus, Aktivität, Sonstiges – mit Ort, Zeiten, Buchungsnummer, Kosten, Anhängen; erscheinen im jeweiligen Tag (Abflug, Check-in/-out, „Übernachtung") |
| **Fotos (Immich)** | Fotos eines Immich-Albums den Orten zuordnen: Vorschläge nach Aufnahmeort (GPS) und -zeit, Sammelauswahl zum Umsortieren, Fotoleiste auf jeder Ortskarte, Vollbild mit „In Immich öffnen“; einzelne Fotos (oder alle eines Orts) für Präsentation und Link ausblenden, ohne die Zuordnung zu verlieren |
| **Präsentation** | Die Reise als chronologische Vollbild-Präsentation: pro Tag ein Kapitel, pro Station eine Übersicht (Google-Infos und -Fotos, eigene Notizen), danach die eigenen Immich-Fotos; ←/→ durch die Bilder, ↑/↓ von Station zu Station, Wischgesten, Diashow, Vollbild, Präsenter-Fernbedienung (Bild ↑/↓) |
| **Öffentlicher Link** | Plan und Präsentation ohne Konto ansehen (nur lesen): geheimer, jederzeit ersetzbarer und beendbarer Link; der Plan zeigt alle Tage mit nummerierten Orten, Uhrzeiten, Google-Infos und -Fotos und den nicht ausgeblendeten Immich-Fotos (für Betrachter abschaltbar), auf Wunsch die Notizen zu den Orten – keine Reservierungen, Ausgaben, Anhänge oder Checklisten |
| **Merkliste** | Orte unabhängig von einer Reise sammeln (Suche, Notizen, nach Land gruppiert, filterbar); jede Reise zeigt die gemerkten Orte im Umkreis von 50 km und übernimmt sie samt Notiz in Liste oder Tag; Ortskarten setzen ihren Ort per Menü auf die Merkliste |
| **KI-Assistent (MCP)** | Claude Code (oder ein anderer MCP-Client) liest und bearbeitet die Reisen über `/mcp`: Orte suchen und einplanen, Tage umsortieren und optimieren, Fahrzeiten, Merkliste, Reservierungen und Ausgaben – mit persönlichen Zugriffstokens, jederzeit widerrufbar |
| **Budget** | Budget und Währung, Ausgaben nach Kategorie, Reservierungskosten fließen automatisch ein |
| **Statistik** | Die Reise in Zahlen (linke Leiste bzw. Knopf oben): Ausgaben, Unterwegs, Tageswerte, Orte & Zeit, Erlebnisse, Wetter (wärmster und kühlster Tag, Regentage, Niederschlag, Sonne, jeder Tag mit Wetter und Temperaturspanne) – jede Kategorie unter ihrer Überschrift zuklappbar (merkt sich der Browser für alle Reisen); Import von Samsung Health, Google Fit und Google-Maps-Zeitachse |
| **Wetter** | Für jeden vergangenen Reisetag holt der Server einmal das Tageswetter (Wetterlage, Höchst- und Tiefstwert, Niederschlag, Sonnenstunden, Wind) von [Open-Meteo](https://open-meteo.com) (ohne Schlüssel, CC BY 4.0) und speichert es in der eigenen Datenbank – damit auch in den täglichen Backups –, sodass es ohne den Dienst erhalten bleibt; stündlich im Housekeeping und beim Ansehen. Ort des Tages: wo die meisten seiner Orte liegen (ohne Transit-Stationen und ausgeblendete Orte; ein Tag hat einen Ort, an einem Reisetag zählt bei Gleichstand das Ziel), sonst die Unterkunft, sonst das Reiseziel; ändern sich die Orte eines Tages, wird er neu geholt. Die letzten Tage kommen vorläufig aus der Vorhersage und werden durch die Messwerte ersetzt, sobald das Archiv sie hat (nach etwa sechs Tagen). Angezeigt am Tageskopf in Reiseplan und Zeitstrahl und in der Statistik (`WEATHER_PROVIDER`) |
| **Datumsänderung** | Überlappende Zeiträume behalten jeden Plan auf seinem Datum (vorne/hinten kürzen oder verlängern); ein komplett verschobener Zeitraum nimmt den Plan mit. Einträge wegfallender Tage landen in der ersten Liste; eine Etappe, deren erster Tag wegfällt, beginnt am nächsten verbliebenen ihrer Tage (ohne verbliebene Tage entfällt sie) |

## Aufbau

```
apps/server     Fastify-API, SQLite (better-sqlite3), Google Places/Routes-Proxy, liefert die Web-App aus
apps/web        React 18 + Vite + Tailwind, TanStack Query, dnd-kit, @vis.gl/react-google-maps
packages/shared Typen, zod-Schemas (Validierung für beide Seiten), Routenoptimierung, Datums-Helfer
deploy/homelab  Vorlagen für gitops-homelab (Komodo-Stack, Compose mit Traefik, Vault-Template)
```

- **Ein Container**, eine SQLite-Datei und ein Upload-Ordner unter `/data`.
- **Google-Schlüssel bleibt auf dem Server**: Ortssuche, Details, Fotos und Routen laufen über `/api/places/*`
  (öffentliche Präsentationslinks über `/api/public/*`, beschränkt auf die Orte der geteilten Reise).
  Nur der (per HTTP-Referrer beschränkte) Browser-Schlüssel für die Karte geht an angemeldete Nutzer.
- **Kosten**: Google berechnet jeden Abruf (Fotos und Enterprise-Felder wie Bewertung nur 1000 im Monat frei).
  Googles Bewertungen und Preisniveau werden nie abgefragt (sie heben jeden Abruf in die Enterprise-Stufe; die Sterne in
  Itinera sind die eigenen). Gespeicherte Orte nutzen eine schlanke Field-Mask, volle Details (Öffnungszeiten, Website, …) erst beim
  Aufklappen. Details und Routen werden ein Jahr gecacht, Suchen 30 Tage, „keine Route" 7 Tage (ÖPNV 30), ein fehlendes Foto
  30 Tage; Autocomplete nutzt Session-Tokens. **Fotos** werden einmal heruntergeladen und dauerhaft in
  `DATA_DIR/place-photos` gespeichert (zwei Größen, 480 und 1600 px; `PLACE_PHOTO_DAYS` kann sie nach so vielen Tagen
  erneuern lassen, die alte Kopie bleibt dabei Ersatz), Seitenaufrufe und Neustarts kosten dann nichts; abgelaufene
  Foto-Namen werden über die Place-ID mit der günstigsten Field-Mask erneuert. Eine **harte Obergrenze** zählt jeden
  Google-Abruf in der Datenbank (`GOOGLE_DAILY_LIMIT` 300 Ortsabrufe und 300 Fotos pro Tag, `GOOGLE_MONTHLY_LIMIT` je 1000 pro Monat, damit keine Abrufart über Googles Freikontingent kommt;
  Autovervollständigung und Routen je 1000 pro Tag, 8000 bzw. 5000 pro Monat) und lehnt darüber mit 429 ab; jeder Abruf steht
  als `google api call` im Log.
- **Sicherheit**: scrypt-Passwörter, Session-Cookie (`HttpOnly`, `SameSite=Lax`, Token nur gehasht gespeichert),
  CSRF-Header-Pflicht für alle schreibenden Requests, Rate-Limits für Login und alle Google-Pfade, CSP, Uploads unter
  Zufallsnamen und riskante Typen nur als Download, jede Reise nur für ihre Besitzerin/ihren Besitzer sichtbar – außer über einen
  selbst erstellten Präsentationslink (geheim, nur gehasht gespeichert, nur lesend, jederzeit beendbar, `noindex`),
  optionaler `SETUP_TOKEN` für die Registrierung, optional Anmeldung über OpenID Connect (Authentik; Authorization Code
  mit PKCE, `state` und `nonce`, ID-Token-Signatur gegen die JWKS des Anbieters geprüft), Google-Fehlertexte nur im Log. Zugriffstokens für KI-Assistenten
  (`Authorization: Bearer`) werden nur gehasht gespeichert und ignorieren Cookies; sie erreichen nur `/mcp` und die
  API-Routen, die dessen Werkzeuge aufrufen, dazu `GET /api/visited-places` (Liste `TOKEN_ROUTES`) – nicht Anmeldung,
  Tokens, Freigabelinks, Kalender-Abos, Exporte, Anhänge, Fotos, das Titelbild oder das Löschen von Reisen. Ein
  Nur-Lese-Token bekommt davon nur die `GET`-Routen und in `/mcp` nur die lesenden Werkzeuge.
- **Betrieb**: Migrationen beim Start, stündliches Housekeeping (Sessions, Cache, gelöschte Einträge, fehlendes Wetter vergangener Tage), täglicher
  konsistenter SQLite-Snapshot in `/data/backups`, Suchbegriffe und OIDC-Codes aus Query-Strings landen nicht im Log.

## Google Maps Platform einrichten

In der [Google Cloud Console](https://console.cloud.google.com/google/maps-apis) aktivieren:

1. **Places API (New)** und **Routes API** → Server-Schlüssel (`GOOGLE_MAPS_API_KEY`), auf diese beiden APIs beschränken.
2. **Maps JavaScript API** → Browser-Schlüssel (`GOOGLE_MAPS_BROWSER_KEY`), per HTTP-Referrer beschränken
   (`http://localhost:8420/*` für Docker, `http://localhost:5173/*` für `npm run dev`, `https://itinera.pendzialek.net/*`).
3. Optional eine **Map ID** (Map Management, Typ JavaScript/Vektor) → `GOOGLE_MAPS_MAP_ID`. Ohne sie wird `DEMO_MAP_ID` genutzt.
4. Ein **Budget mit Alarm** im Abrechnungskonto anlegen und bei Bedarf Tageskontingente für die APIs begrenzen.

Ohne Schlüssel läuft die App mit `PLACES_PROVIDER=mock` auf Offline-Testdaten (Lissabon, Porto, Rom) – ohne Karte.

### Ruhigere Karte (Kartenstil)

Die Planungskarte ist eine Vektorkarte mit Map ID; ihre Farben kommen aus dem Kartenstil, der in der Cloud Console an
diese Map ID gehängt ist – der Code kann sie nicht ändern (mit `DEMO_MAP_ID` gibt es keinen eigenen Stil). Ein gedämpfter
Stil liegt in [`apps/web/src/features/trip/mapStyles/muted.json`](apps/web/src/features/trip/mapStyles/muted.json):
blasse Landflächen, helles Wasser, ruhige Straßen, keine Geschäfte/Behörden/Ärzte/Schulen; Sehenswürdigkeiten und
Parks bleiben anklickbar (zum Hinzufügen). Er ist mit dem grauen Stil der Statistik-Karte verwandt
([`monochrome.ts`](apps/web/src/features/trip/mapStyles/monochrome.ts)), den die App selbst setzt.

1. In der Cloud Console **Google Maps Platform → Map Styles** öffnen und **Create style** wählen.
2. Den Reiter **JSON** wählen und `muted.json` per **Upload JSON File** hochladen (oder den Inhalt einfügen).
   Die Datei ist im klassischen JSON-Format (`featureType`/`elementType`/`stylers`); die Console meldet das und wandelt
   sie ins neue Format um – laut Google nur näherungsweise, also die Vorschau prüfen.
3. **Customize** → bei Bedarf nachjustieren → **Save**, einen Namen vergeben (z. B. „Itinera gedämpft“) → **Save**.
4. **Map Management** öffnen, die Map ID aus `GOOGLE_MAPS_MAP_ID` wählen, unter **Map styles** bei **Light mode** auf
   **Edit** klicken, den neuen Stil auswählen → **Done** → **Save**.

Änderungen am Stil können laut Google einige Stunden brauchen, bis sie in der App ankommen. Ohne JSON geht es auch:
unter **Create style** → **Google styles** **Light** und als Thema **Monochrome** wählen und mit **Customize**
Points of Interest (außer Sehenswürdigkeiten und Parks) ausblenden, Wasser und Landflächen aufhellen.

Die Statistik-Ansicht der Karte braucht nichts davon: Sie zeigt eine eigene Rasterkarte ohne Map ID in Grautönen, nur
mit der Heatmap. Diese zweite Karte wird beim ersten Öffnen der Statistiken je Seitenaufruf erzeugt und zählt bei Google
als weiterer Kartenaufruf (Dynamic Maps).

## Lokal mit Docker

```bash
cp .env.example .env    # Schlüssel eintragen oder PLACES_PROVIDER=mock setzen
docker compose up --build -d
```

Dann <http://localhost:8420> öffnen (Port über `ITINERA_PORT`) und das erste Konto anlegen (danach ist die
Registrierung zu, außer `ALLOW_REGISTRATION=true`). Daten liegen im Volume `itinera_itinera-data`;
`docker compose down -v` setzt alles zurück.

## Entwicklung

```bash
npm install
npm run dev        # API auf :8080 (tsx watch), Web auf :5173 mit Proxy auf /api
npm run check      # Prettier-Check, ESLint, TypeScript, alle Tests
npm run format     # Prettier auf alles anwenden
npm run build      # web/dist und server/dist
```

Tests: `packages/shared` (Routenoptimierung, Polyline, Datumslogik), `apps/server` (API über `fastify.inject` mit
In-Memory-SQLite und Mock-Provider: Auth, OIDC gegen einen Fake-Anbieter mit eigenem Schlüssel, Rechte, CSRF, Tage-Sync,
Reorder, Uploads, Google-Mapping mit Fake-fetch),
`apps/web` (Formatierung, Drag-and-Drop-Logik, Budget, Ortssuche, Inline-Editing mit Testing Library).

## Konfiguration

Alle Variablen stehen mit Erklärung in [.env.example](.env.example). Wichtig für den Betrieb hinter Traefik:
`TRUST_PROXY=1` (genau ein Proxy davor; setzt auch `Secure`-Cookies und HSTS).

Secrets als Dateien: `GOOGLE_MAPS_API_KEY`, `IMMICH_API_KEY`, `OIDC_CLIENT_SECRET` und `SETUP_TOKEN` lassen sich
auch über `<NAME>_FILE` setzen (z. B. `OIDC_CLIENT_SECRET_FILE=/run/secrets/oidc_client_secret`). Ein gesetztes
`<NAME>` gewinnt, eine leere Datei gilt als nicht gesetzt, eine unlesbare Datei bricht den Start ab.

### Fotos aus Immich

1. In Immich unter **Konto → API-Schlüssel** einen Schlüssel mit `album.read`, `asset.read` und `asset.view` anlegen.
2. `IMMICH_URL` (wie der Server Immich erreicht) und `IMMICH_API_KEY` setzen, optional `IMMICH_PUBLIC_URL`.
3. In der Reise oben **Fotos** wählen, das Album aussuchen (Alben aus dem Reisezeitraum stehen oben) und die
   Vorschläge prüfen: Ein Foto mit GPS geht an den nächstgelegenen Ort seines Aufnahmetags (bis 1,5 km), sonst an
   einen Ort irgendwo im Plan, an dem es direkt aufgenommen wurde (bis 250 m); ohne GPS an den Ort, in dessen
   geplanter Uhrzeit es entstand.

Die Bilder laufen über den Server (der Schlüssel erreicht den Browser nie); gespeichert werden nur die Zuordnungen.
Die Bibliothek gehört dem Schlüsselinhaber, deshalb sieht sie nur das erste Konto – oder die Konten in `IMMICH_USERS`.
Dort nur bereits angelegte Konten eintragen: E-Mail-Adressen werden nicht bestätigt, bei offener Registrierung könnte
sonst jemand eine eingetragene Adresse zuerst registrieren.

### Anmeldung über Authentik (OpenID Connect)

1. In Authentik einen **OAuth2/OpenID-Provider** anlegen: Client-Typ *Confidential*, Redirect-URI (strict)
   `<PUBLIC_URL>/api/auth/oidc/callback`, einen **Signaturschlüssel** wählen (z. B. das selbstsignierte
   authentik-Zertifikat – ohne ihn signiert Authentik mit dem Client-Secret, und die App lehnt das ID-Token ab),
   Scopes `openid`, `email`, `profile`. Dazu eine **Anwendung** mit diesem Provider; ihr Slug ergibt den Issuer
   `https://auth.<domain>/application/o/<slug>/`. Wer die Anwendung nutzen darf, legt eine Gruppen- oder
   Policy-Bindung an der Anwendung in Authentik fest.
2. `PUBLIC_URL`, `OIDC_ISSUER` (genau wie im Discovery-Dokument, mit Schrägstrich am Ende), `OIDC_CLIENT_ID` und
   `OIDC_CLIENT_SECRET` setzen; optional `OIDC_NAME` (Beschriftung des Knopfs), `OIDC_ALLOWED_GROUPS`.
3. Die Anmeldeseite zeigt dann **Mit Authentik anmelden** über dem Passwortformular.
4. Vorhandene Konten: mit Passwort anmelden und im Benutzermenü **Mit Authentik verknüpfen** wählen. Verknüpft wird
   das Konto, das in diesem Browser bei Authentik angemeldet ist (oder sich dort anmeldet); zurück in der App sagt ein
   Hinweis, welches es war. Ein erzwungenes erneutes Anmelden (`prompt=login`) lehnt Authentik für angemeldete Nutzer
   ab („Der Flow gilt nicht für den aktuellen Nutzer“). Danach führt der Knopf auf der Anmeldeseite in genau dieses
   Konto, und das Benutzermenü zeigt, mit welchem Authentik-Konto (E-Mail oder Benutzername) es verknüpft ist. **Verknüpfung mit Authentik lösen** gibt es nur,
   solange das Konto ein Passwort als Zugang behält.

Wer sich so anmeldet, wird über Issuer und Subject wiedererkannt, nicht über die E-Mail-Adresse; ein Konto ist mit
höchstens einem Authentik-Konto verknüpft. Ohne Verknüpfung über das Benutzermenü wird bei der ersten Anmeldung ein
vorhandenes Konto mit derselben Adresse verknüpft – aber nur, wenn der Anbieter die Adresse als bestätigt meldet
(`email_verified`) oder `OIDC_TRUST_EMAIL=true` gesetzt ist, und nur, wenn das Konto noch nicht verknüpft ist.
Authentiks Standard-Mapping meldet Adressen als unbestätigt und lässt doppelte Adressen zu: `OIDC_TRUST_EMAIL` nur als
Notlösung (z. B. mit `PASSWORD_LOGIN=false`), nur solange sich dort niemand eine fremde Adresse eintragen kann, und
nach der ersten Anmeldung wieder entfernen. Sonst entsteht ein neues Konto nach denselben Regeln wie bei der
Registrierung (das erste immer, weitere nur mit `OIDC_REGISTRATION=true`, Standard ist `ALLOW_REGISTRATION`; mit
`OIDC_REGISTRATION=true` und `ALLOW_REGISTRATION=false` legt Authentik Konten an, das Passwort-Formular bleibt zu); ist ein `SETUP_TOKEN` gesetzt, kann das
erste Konto nur mit `OIDC_ALLOWED_GROUPS` über Authentik entstehen, sonst wird es mit E-Mail und Code registriert und
dann verknüpft (zusammen mit `PASSWORD_LOGIN=false` warnt die App beim Start, dass es niemand anlegen könnte). Danach
schützt `SETUP_TOKEN` mit `ALLOW_REGISTRATION=true` nur die Registrierung mit Passwort: Wen die Authentik-Anwendung
zulässt, bekommt ein Konto ohne Code – Authentik entscheidet. Solche Konten haben kein Passwort. `PASSWORD_LOGIN=false` schaltet Anmeldung und Registrierung mit
Passwort ganz ab; ohne OIDC startet die App damit nicht. Abmelden beendet nur die Sitzung in Itinera, nicht die bei
Authentik.

Jemandem den Zugang zu entziehen, heißt in Authentik nur: keine neue Anmeldung über Authentik mehr. Offene Sitzungen
laufen weiter – eine genutzte Sitzung verlängert sich immer wieder und läuft nie ab, nur eine bis zu `SESSION_DAYS`
ungenutzte –, Zugriffstokens (`itn_…`) bleiben gültig, und ein Passwort des Kontos funktioniert weiter. Siehe dazu das [Deploy-README](deploy/homelab/apps/docker/itinera/README.md#sign-in-through-authentik).

### Claude per MCP anbinden

1. In der App oben rechts im Benutzermenü **KI-Assistent (MCP)** öffnen, einen Namen vergeben und **Token erstellen**.
   Der Token (`itn_…`) wird nur dieses eine Mal angezeigt.
2. Den angezeigten Befehl im Terminal ausführen, z. B.:

   ```bash
   claude mcp add --transport http --scope user itinera https://itinera.pendzialek.net/mcp --header "Authorization: Bearer itn_…"
   ```

   `--scope user` macht den Server in jedem Ordner verfügbar (ohne gilt er nur im aktuellen). Der Befehl landet samt Token
   im Verlauf der Shell.

3. In Claude Code stehen dann Werkzeuge wie `list_trips`, `get_trip`, `search_places`, `add_place`, `update_item`,
   `get_day_route` und `optimize_day` bereit. Sie laufen über dieselbe API wie die Web-App (gleiche Prüfungen, Rechte und
   Rate-Limits); Änderungen erscheinen sofort im Planer, gelöschte Einträge lassen sich 24 h wiederherstellen.

Ein Token sieht und ändert alle Reisen seines Kontos, aber nur über diese Werkzeuge: Reisen löschen oder teilen,
Kalender-Abos, Exporte, Anhänge, Fotos, Titelbild, Konto und Tokens bleiben der Anmeldung im Browser vorbehalten. Im selben Dialog
stehen alle Zugriffe mit letzter Nutzung; nicht mehr gebrauchte dort widerrufen (höchstens 20 pro Konto).

Mit **Nur lesen** entsteht ein Token, der nichts ändern kann: Jede schreibende Methode (`POST`, `PATCH`, `PUT`, `DELETE`)
antwortet mit `403 read_only`, und `/mcp` bietet ihm nur die lesenden Werkzeuge an (`list_trips`, `get_trip`,
`search_places`, `get_day_route`, …). Gedacht für Dienste, die nur anzeigen.

### Besuchte Orte für die Website

`GET /api/visited-places?since=JJJJ-MM-TT&until=JJJJ-MM-TT` (Bearer-Token, ein Nur-Lese-Token genügt) liefert die Orte,
an denen die Besitzerin oder der Besitzer zwischen den beiden Tagen (beide eingeschlossen) war – für die Karte auf der
Profilseite der Website ([axelcypher/website#15](https://github.com/axelcypher/website/issues/15)):

```json
{ "since": "2023-11-03", "until": "2026-11-03",
  "places": [{ "date": "2026-05-01", "lat": 38.6916, "lng": -9.216, "kind": "place" }] }
```

- `place`: Orte in Tagesabschnitten eigener Reisen, nicht gelöscht, sobald der Tag in der Zeitzone der Reise vorbei ist;
  Transit-Stationen (nur durchreist oder umgestiegen) und Zwischenstopps in der Unterkunft zählen nicht, Highlights tragen
  zusätzlich `"highlight": true`
- `lodging`: Unterkünfte mit Ort, am Check-in-Tag
- `visit`: von der Google-Timeline aufgezeichnete Aufenthalte, auch vom laufenden Tag

Keine Namen, keine Ids, ungerundete Koordinaten (gerundet wird auf der Website). Fehler: `400 invalid_date`, `401`, jeweils
mit `error`, `message` und `detail` (derselbe Text).

## Deployment (Komodo)

Vorbereitet, aber **noch nicht aktiv** – nichts davon liegt bisher in `gitops-homelab`:

- [.github/workflows/ci.yml](.github/workflows/ci.yml) – ruft den Standard-Workflow `container.yml` aus
  [axelcypher/ci-workflows](https://github.com/axelcypher/ci-workflows) auf (GitHub-hosted): PRs gegen `dev`/`main`
  prüfen (`npm audit`, Format-Check, Lint, Typecheck, Tests) und bauen ein Testimage mit
  [Smoke-Test](scripts/smoke-test.sh) (Health, SPA, Config, Nicht-Root); ein Push auf `dev` veröffentlicht
  `ghcr.io/axelcypher/itinera-app:dev`. Ein Merge nach `main` mit neuer `version` in `package.json` (oder ein Tag `v*`)
  ist das Release: Image `vX.Y.Z`/`latest`, Tag und GitHub-Release, danach ein PR im GitOps-Repo, der nur das Image-Tag setzt.
- [.github/dependabot.yml](.github/dependabot.yml) – hält gepinnte Actions, das per Digest gepinnte Basis-Image und npm aktuell.
  Das MCP-SDK (`@modelcontextprotocol/sdk`) bringt rund 80 Pakete ins Produktions-Image (u. a. express, hono, ajv, jose),
  die bei seinen Updates mitkommen.
- [deploy/homelab](deploy/homelab) – Vorlagen im Layout von `gitops-homelab` (Bind-Mount unter `DATA_ROOT` für das
  restic-Backup, Init-Chown wie bei closeby, Vault-Template, Komodo-Stack auf `vm-docker-01` mit `auto-deploy`). Die Reihenfolge der
  Aktivierung (Vault zuerst!) steht in [deploy/homelab/apps/docker/itinera/README.md](deploy/homelab/apps/docker/itinera/README.md).
