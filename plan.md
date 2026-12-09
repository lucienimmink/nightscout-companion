# Nightscout Companion: implementatieplan

> Status: uitvoerbaar werkplan voor een worker agent  
> Taal: Nederlands  
> Doel: een zelfstandige, moderne webinterface bovenop een bestaande Nightscout-installatie, zonder Nightscout zelf aan te passen.

## 1. Opdracht en uitgangspunten

Bouw een zelfstandig deploybare webapplicatie met een Lit/TypeScript-frontend en een Node.js/Fastify Backend for Frontend (BFF). De BFF haalt gegevens op uit een door de gebruiker via de UI geconfigureerde Nightscout-instance en levert een eigen, stabiel API-contract aan de frontend. De BFF distribueert wijzigingen via Server-Sent Events (SSE). De applicatie draait in Docker naast Nightscout, onder andere op een Synology NAS.

### Vaststaande keuzes

- Frontend: browser-native webplatform, Lit en TypeScript; Vite voor bundling.
- Styling: native CSS, CSS custom properties, responsive ontwerp; geen Tailwind of zwaar frontendframework.
- styling op basis van libadwaita. Licht, donker en systeem thema. Aanpasbaar door de gebruiker.
- BFF: Node.js, TypeScript, Fastify.
- Data: Nightscout REST API als eerste adapter; geen directe browser-toegang tot Nightscout.
- Realtime naar de browser: SSE, niet WebSockets of browser-polling.
- Synchronisatie BFF → Nightscout: efficiënte polling met configureerbaar interval en backoff, zolang er geen geschikte pushbron is.
- Configuratie: Nightscout-URL en verbindingsinstellingen zijn via de UI te wijzigen en worden persistent bewaard; geen herdeploy nodig.
- Opslag: SQLite op persistent Docker-volume; geheimen nooit in API-responses of logs.
- Deployment: één image waarin de BFF ook de gebouwde frontend serveert; Docker Compose als referentie.
- Eerste release: één actieve Nightscout-verbinding, met datamodel dat later meerdere verbindingen toelaat.
- Eerste release: read-only glucose-dashboard. Geen medische adviezen, doseringsbeslissingen of vervanging van primaire alarmen.

### Niet-doelen voor MVP

- Nightscout forken of de originele UI vervangen/verwijderen.
- Directe databaseverbinding met de MongoDB van Nightscout.
- Schrijven van treatments, insuline, koolhydraten of pompinstellingen.
- Closed-loop-besturing, medische voorspellingen of eigen alarmering als veiligheidsvoorziening.
- Multi-useraccounts, multi-tenant SaaS of ondersteuning voor meerdere gelijktijdig actieve instances.

## 2. Doelarchitectuur

```text
Browser
  └─ Lit Web Components + native CSS
       ├─ GET /api/v1/dashboard
       ├─ GET /api/v1/glucose/history?from=...&to=...
       ├─ /api/v1/connections (beheer via beveiligde sessie)
       └─ GET /api/v1/events (EventSource/SSE)
                │ same origin
                ▼
         Fastify BFF
          ├─ sessies en autorisatie
          ├─ configuratie-API
          ├─ SQLite repository + secret management
          ├─ Nightscout-adapter en normalisatie
          ├─ synchronisatie/cache
          └─ SSE event broadcaster
                │ Docker-netwerk / HTTPS
                ▼
         Nightscout REST API
                │
                ▼
         Bestaande Nightscout-opslag
```

Frontend en API worden vanaf dezelfde origin aangeboden. Nightscout blijft onafhankelijk beschikbaar en fungeert als bron van waarheid. De BFF mag historische gegevens kort cachen, maar is geen tweede medisch bronsysteem.

## 3. Repository en ontwikkelomgeving

Gebruik een pnpm-workspace met minimaal:

```text
/
├── apps/
│   ├── web/                   # Lit + Vite
│   │   └── src/
│   │       ├── app/
│   │       ├── components/
│   │       ├── pages/
│   │       ├── state/
│   │       ├── services/
│   │       └── styles/
│   └── server/                # Fastify BFF
│       └── src/
│           ├── routes/
│           ├── auth/
│           ├── connections/
│           ├── nightscout/
│           ├── sync/
│           ├── events/
│           └── persistence/
├── packages/
│   └── contracts/             # Gedeelde DTO's/schema's
├── Dockerfile
├── compose.yaml
├── .env.example
├── README.md
└── plan.md
```

Aanbevolen: TypeScript strict, ESLint, Prettier, Vitest, Playwright, Zod, pnpm. Gebruik ondersteunde actuele Node.js LTS-versie en pin deze expliciet in Dockerfile en engines. Kies pas een chartbibliotheek na een korte technische spike; vergelijk native SVG/D3 en Apache ECharts op toegankelijkheid, interactiviteit, performance en onderhoudbaarheid.

## 4. Functionele eisen

### 4.1 Onboarding en verbindingen

Bij eerste start verschijnt een setupflow. Een geautoriseerde beheerder kan:

1. Een naam en Nightscout-base-URL invoeren.
2. Een door de gebruikte Nightscout-versie ondersteunde authenticatiemethode configureren, bij voorkeur een beperkt API-token waar mogelijk.
3. De verbinding testen; toon bereikbaarheid, autorisatiestatus en bruikbare foutmelding zonder geheimen te lekken.
4. De configuratie opslaan en de verbinding actief maken.
5. Later de URL/credentials aanpassen, de verbinding opnieuw testen of verwijderen.

Maak de URL dus een instelbare applicatievariabele in de UI, niet uitsluitend een Docker-environmentvariabele. Environmentvariabelen mogen alleen dienen als optionele bootstrap/defaults. Bewaar verbindingsinstellingen server-side. Voorzie een persistent datamodel met `id`, `name`, `baseUrl`, `authType`, `secretRef`, `enabled`, `createdAt`, `updatedAt`; maximaal één actieve verbinding in MVP. Geef secrets nooit terug aan de client.

### 4.2 Dashboard

Toon minimaal:

- Actuele glucosewaarde met eenheid, trendrichting en optioneel delta indien betrouwbaar beschikbaar.
- Tijdstip van de meting en duidelijke indicator bij verouderde of ontbrekende data.
- Glucosehistorie voor 3, 6, 12 en 24 uur.
- Duidelijke grenswaarden, met kleuren én tekst/symbolen; niet uitsluitend kleurcodering.
- Status van verbinding en laatste succesvolle synchronisatie.
- Loading-, empty-, offline- en error-states.

Laat de gebruiker tijdsperiode, weergave-eenheid en visuele voorkeuren kiezen. Verander de betekenis van bronwaarden niet stilzwijgend. Presenteer trend, delta en status alleen als de data dit rechtvaardigt.

### 4.3 Historie en uitbreidbaarheid

Ontwerp een afzonderlijke historiepagina met datumselectie en interactieve grafiek. Treatments, Time in Range, statistieken en persoonlijke dashboardindeling zijn vervolgfases, niet blokkerend voor de eerste werkende versie. Documenteer welke Nightscout-velden en API-versies werkelijk ondersteund zijn.

## 5. API-contract (voorstel v1)

```http
GET    /api/v1/health
GET    /api/v1/connections
POST   /api/v1/connections
PATCH  /api/v1/connections/:id
DELETE /api/v1/connections/:id
POST   /api/v1/connections/:id/test
POST   /api/v1/connections/:id/activate
GET    /api/v1/dashboard
GET    /api/v1/glucose/current
GET    /api/v1/glucose/history?from=<ISO8601>&to=<ISO8601>
GET    /api/v1/events
```

Alle endpoints behalve een minimale healthcheck vereisen een geldige applicatiesessie. Mutaties vereisen beheerrechten. Definieer contracts in gedeelde schema's en valideer request én response. Gebruik consistente foutobjecten (`code`, `message`, optioneel `details` zonder secrets). Maak OpenAPI-documentatie waar praktisch.

Voorbeeld van een genormaliseerd meetobject:

```typescript
export interface GlucoseReading {
  id: string;
  timestamp: string;            // ISO 8601 UTC
  valueMgDl: number;            // canonieke interne eenheid
  direction?: string;           // alleen gevalideerde bronwaarde
  deltaMgDl?: number;           // alleen indien betrouwbaar berekend
  source?: string;
}

export interface GlucoseSnapshot {
  current: GlucoseReading | null;
  history: GlucoseReading[];
  fetchedAt: string;
  latestReadingAt: string | null;
  connectionStatus: 'connected' | 'degraded' | 'disconnected';
  stale: boolean;
}
```

Converteer voor presentatie naar mmol/L indien gewenst, met expliciete afrondingsregels; behoud canonieke meetwaarden intern. Controleer de werkelijke Nightscout-endpoints en authenticatie van de doelversie vóór implementatie. Neem geen API-gedrag aan zonder integratietest.

## 6. SSE en synchronisatie

- Eén BFF-synchronisatielus per actieve verbinding; browsers veroorzaken niet elk een eigen Nightscout-poll.
- Poll standaard ongeveer iedere 30 seconden, configureerbaar met redelijke onder- en bovengrens; respecteer rate limits en fouten.
- Normaliseer, sorteer en dedupliceer metingen op stabiele bronidentiteit/tijdstip.
- Publiceer alleen betekenisvolle wijzigingen naar alle geautoriseerde SSE-clients.
- Stuur bij nieuwe SSE-verbinding direct een initiële snapshot of een expliciet `snapshot`-event; frontend hoeft niet te wachten op de volgende poll.
- Eventtypen: `snapshot`, `glucose.updated`, `connection.status`, `heartbeat` en `resync.required`.
- Verstuur periodieke heartbeat-commentaren om verbindingen actief te houden; gebruik SSE `id` waar nuttig.
- EventSource reconnect automatisch; na reconnect altijd toestand reconciliëren, zonder te vertrouwen op onbeperkte eventretentie.
- Bij bronfouten: exponential backoff met jitter, behoud laatste bekende data met expliciete stale-status, geen verzonnen glucosewaarden.
- Bij wisselen van actieve verbinding: synchronisatietaak stoppen, cache isoleren/leegmaken, nieuwe taak starten en clients een resync laten uitvoeren.
- Bij shutdown: timers, upstream requests en SSE-connecties netjes beëindigen.

SSE wordt uitsluitend gebruikt voor server-naar-browser updates. Frontendmutaties lopen via normale beveiligde HTTP-requests. Gebruik cookiegebaseerde sessies zodat native `EventSource` op dezelfde origin kan werken zonder tokens in querystrings.

## 7. Security en privacy

Medische gegevens vereisen een veilige standaardconfiguratie:

- Verplicht authenticatie voor dashboard, geschiedenis, instellingen en SSE. Eerste setup alleen via expliciete, veilige bootstrapflow; voorkom dat een onbevoegde bezoeker de eerste beheerder kan claimen.
- Gebruik veilige sessiecookies (`HttpOnly`, `Secure` bij HTTPS, `SameSite`) en CSRF-bescherming voor mutaties.
- Gebruik TLS via reverse proxy bij externe toegang; publiceer de container bij voorkeur alleen achter de bestaande proxy.
- Bewaar Nightscout-credentials versleuteld at rest met een sleutel buiten SQLite (bijvoorbeeld Docker secret of beveiligde omgevingsvariabele). Documenteer sleutelrotatie en back-up/herstel. Een hash is niet geschikt voor credentials die de BFF later moet gebruiken.
- Bescherm tegen SSRF: valideer schema, hostname/IP, DNS-resolutie en redirects, inclusief DNS-rebinding. Standaard HTTPS en publieke hosts; lokale Docker-hostnames/privéadressen uitsluitend via expliciete server-side allowlist. Laat de browser die allowlist niet zelf verruimen.
- Stel timeouts, response-size-limieten en requestlimieten in voor upstream calls; log nooit tokens, cookies of medische payloads.
- Voeg security headers, strikte CORS/same-origin policy, dependency scanning en minimale containerrechten toe.
- Beperk caching van gevoelige responses (`Cache-Control: no-store` waar passend). Gebruik geen externe analytics of trackers.
- Houd alarmen en medische veiligheidsfunctionaliteit bij de bestaande gevalideerde systemen; dit dashboard is aanvullend.

## 8. UI-architectuur en design

Gebruik semantische HTML, keyboardnavigatie, toegankelijke labels, contrast en `prefers-reduced-motion`. Definieer design tokens met CSS custom properties, inclusief light/dark mode. Houd presentatiecomponenten onafhankelijk van Nightscout-dataformaten.

Voorstel componenten:

```text
<app-shell>
<connection-setup>
<connection-settings>
<glucose-dashboard>
<glucose-reading>
<glucose-trend>
<glucose-chart>
<sync-status>
<history-view>
```

Een centrale client-side store/service beheert de enkele EventSource-verbinding, snapshotstate en reconnectstatus. Components subscriben op state en openen niet ieder hun eigen SSE-verbinding. Maak het dashboard bruikbaar op telefoon, tablet en desktop. Ontwerp eerst een sobere informatiehiërarchie, daarna pas visuele verfijning.

## 9. Docker en operations

- Multi-stage Dockerfile: dependencies installeren, packages bouwen, alleen benodigde runtimebestanden in slanke productie-image.
- Container draait als non-root; schrijfbare directory alleen voor SQLite en noodzakelijke runtimebestanden.
- Persistente volume voor SQLite; WAL-mode en consistente back-upstrategie documenteren.
- `compose.yaml` met healthcheck, restart policy, expliciete poort, netwerk en volume.
- Nightscout hoeft niet in dezelfde Compose-stack te staan; bestaande Docker-netwerkverbinding of HTTPS-URL moet mogelijk zijn.
- `/api/v1/health` geeft geen medische data of secrets vrij; optionele aparte geauthenticeerde readiness/statusinformatie.
- Ondersteun graceful shutdown, gestructureerde logging en eenvoudige foutdiagnostiek.
- Documenteer reverse-proxyconfiguratie voor SSE: streaming, buffering uit, voldoende idle timeout.
- Publiceer `.env.example` zonder echte secrets; leg uit hoe secrets en encryptiesleutel veilig worden aangeleverd.

## 10. Werkpakketten en volgorde

### WP1: Skeleton en quality gates

Maak monorepo, TypeScript-configuratie, lint/format/test scripts, Fastify-server, Lit-app, gedeelde contracts en werkende lokale devomgeving. Voeg CI-checks toe.

**Acceptatie:** `pnpm install`, `pnpm lint`, `pnpm test`, `pnpm build` slagen; frontend en API zijn bereikbaar.

### WP2: Persistente configuratie en beveiligde setup

Implementeer SQLite-migraties, verbindingen-CRUD, secret management, applicatiesessie, autorisatie, inputvalidatie en testverbinding. Maak de UI-setupflow.

**Acceptatie:** URL en credentials via UI opslaan en wijzigen; na containerrestart behouden; secrets niet zichtbaar in responses/logs; ongeautoriseerde toegang geweigerd.

### WP3: Nightscout-adapter

Onderzoek de doel-API, implementeer getypeerde client, timeouts, foutafhandeling, authenticatie en normalisatie. Voeg tests toe met fixtures en mockserver, inclusief lege, vertraagde en ongeldige responses.

**Acceptatie:** actuele en historische metingen komen als valide eigen DTO's uit de BFF; geen direct Nightscout-verkeer vanuit de browser.

### WP4: Synchronisatie en SSE

Implementeer één scheduler, cache, deduplicatie, event broadcaster, heartbeat, reconnect en stale-detectie. Maak een frontend-SSE-service met state-store.

**Acceptatie:** twee open browsers ontvangen dezelfde nieuwe meting via SSE zonder dubbele upstream polling; netwerkuitval en herstel zijn zichtbaar en robuust.

### WP5: Dashboard en historie

Bouw toegankelijke Lit-componenten, responsive layout, glucoseweergave, trend, tijdsindicatie en historieplot. Voeg loading/empty/error/stale-states toe.

**Acceptatie:** dashboard toont betrouwbare waarden en juiste eenheden; bruikbaar op mobiel en desktop; geen foutieve geruststellende status bij ontbrekende data.

### WP6: Containerisatie en documentatie

Maak productie-Dockerfile, Compose-configuratie, healthchecks, volume, installatiehandleiding, configuratie-instructies, back-up/herstel en troubleshooting.

**Acceptatie:** schone deployment naast een bestaande Nightscout-container; instellingen blijven behouden na image-update; bestaande Nightscout werkt ongewijzigd.

### WP7: Verificatie en hardening

Voer unit-, integratie-, browser- en beveiligingstests uit. Test SSRF-bescherming, authenticatie, reconnect, stale-data, ongeldige eenheden, tijdzones, foutieve Nightscout-credentials en upstream downtime.

**Acceptatie:** alle kritieke scenario's getest, bekende beperkingen gedocumenteerd, geen echte medische gegevens in testfixtures of logs.

## 11. Teststrategie

- Unit: mapping van Nightscout-velden, conversies mg/dL ↔ mmol/L, sortering, deduplicatie, stale-logica.
- Integratie: Fastify-routes, SQLite-migraties, auth, secrets, SSRF, Nightscout mock API, SSE-stream.
- E2E: eerste setup, verbinding testen, opslaan, dashboard, historische selectie, reconnect, wisselen actieve verbinding.
- Negatieve scenario's: onbereikbare instance, verlopen token, HTTP 401/403/429/500, timeouts, lege historie, dubbele en out-of-order metingen, toekomstige timestamps, browser offline.
- Toegankelijkheid: toetsenbord, schermlezerbasis, contrast, mobiele weergave, tekstuele status naast kleur.
- Performance: één poller voor meerdere clients, bounded cache, SSE-clients opruimen na disconnect.

## 12. Definition of Done voor MVP

1. De applicatie draait zelfstandig in Docker naast Nightscout, zonder wijzigingen aan Nightscout.
2. Een beheerder kan een Nightscout-URL en authenticatie via de UI instellen, testen en persistent opslaan.
3. BFF en frontend gebruiken een gedocumenteerd eigen API-contract; de browser ziet geen Nightscout-secret.
4. Actuele en historische glucosemetingen worden correct weergegeven, inclusief timestamps, eenheden en ontbrekende/verouderde data.
5. Updates bereiken meerdere browsers via SSE, met reconnect en zonder per-browser Nightscout-polling.
6. Sessies, CSRF, SSRF, TLS-aanpak, veilige secretopslag en basisautorisatie zijn geïmplementeerd en getest.
7. De UI is responsive, toegankelijk en functioneel zonder een zwaar frontendframework.
8. Build, tests, containerstart, update en herstelprocedure zijn gedocumenteerd en reproduceerbaar.

## 13. Instructies voor de worker agent

1. Gebruik dit document als primaire scope. Houd de architectuur eenvoudig; voeg geen frameworks of infrastructuur toe zonder aantoonbare noodzaak.
2. Werk in de volgorde van de werkpakketten. Lever na ieder pakket werkende code, tests en een korte voortgangsnotitie op.
3. Verifieer Nightscout API-endpoints, authenticatiegedrag en versies aan de hand van actuele officiële broncode/documentatie voordat de adapter wordt gebouwd. Leg afwijkingen van aannames vast.
4. Maak geen gebruik van echte credentials, patiëntgegevens of productiegegevens in tests, screenshots of logging.
5. Kies veilige defaults. Als een veiligheidskritische ontwerpkeuze niet verantwoord zonder gebruikersinput kan worden gemaakt, documenteer het beslispunt en blokkeer uitsluitend het betreffende onderdeel.
6. Vraag alleen om beslissingen die de implementatie daadwerkelijk blokkeren. Anders: kies een eenvoudige, omkeerbare default en documenteer deze.
7. Voeg geen schrijfoperaties naar Nightscout toe in de MVP.
8. Houd README, `.env.example`, API-contracten en Docker-instructies synchroon met de implementatie.
9. Rapporteer aan het eind: gerealiseerde functionaliteit, testresultaten, openstaande risico's en concrete vervolgstappen.

## 14. Open ontwerpbesluiten

Deze punten moeten vroeg in WP1/WP2 expliciet worden gekozen en vastgelegd:

- Initiële beheerderbootstrap en sessiemethode voor een self-hosted installatie.
- Exacte Nightscout-versie(s), ondersteunde endpoints en authvarianten.
- Welke interne Docker-hostnames/netwerken in de server-side SSRF-allowlist mogen.
- Secret-encryptiesleutel: provisioning, rotatie en herstel na back-up.
- Grafiekimplementatie na een beperkte technische vergelijking.
- Definitie van stale-data en synchronisatie-interval; kies veilige defaults en maak deze configureerbaar.

## 15. Mogelijke vervolgfases (niet automatisch implementeren)

- Treatments en koolhydraten als read-only overlays.
- Time in Range, glucosevariabiliteit en andere transparant berekende statistieken.
- Configureerbare dashboardwidgets, thema's en opgeslagen weergavevoorkeuren.
- Ondersteuning voor meerdere actieve Nightscout-verbindingen.
- Andere glucosebronnen via extra adapters.
- PWA/offline shell, met zeer expliciete weergave van de leeftijd van gecachte meetgegevens.

---

**Kernprincipe:** Nightscout beheert de data; de BFF beheert integratie, veiligheid en realtime distributie; Lit beheert de gebruikerservaring. De bestaande Nightscout-interface en primaire medische waarschuwingen blijven beschikbaar.
