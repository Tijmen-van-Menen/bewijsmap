# Bewijsmap

Lokale webapp om LEF-bewijsstukken te schrijven met Claude en per vaardigheid te uploaden naar Portflow.

## Starten met Docker

Nodig: [Docker](https://docs.docker.com/get-docker/) en een betaald claude.ai-abonnement.

```bash
docker compose up -d --build
```

Log daarna één keer in met je Claude-account. Je krijgt een link om in je browser te openen en plakt de code terug:

```bash
docker compose exec app claude auth login
```

Open http://localhost:4317. De app is alleen bereikbaar vanaf je eigen computer. Je bewijsstukken staan in de map `data/`, je logins in het Docker-volume `login`. Stoppen doe je met `docker compose down`; met `-v` erachter wis je ook je logins.

Bijwerken:

```bash
git pull && docker compose up -d --build
```

## Starten zonder Docker

Nodig: Node 20.11 of nieuwer en [Claude Code](https://code.claude.com), ingelogd met `claude auth login`.

```bash
npm install && npm start
```

Gebruik Docker en `npm start` niet tegelijk: ze delen dezelfde poort en dezelfde map `data/`.

De eerste keer helpt een startmenu je met de Portflow-koppeling, de collectie en je evaluatie.

## Evaluaties

Elke evaluatie heeft een eigen map met bewijsstukken, vragen, doelniveaus en Portflow-collectie. Start je een nieuwe, dan gaat de vorige naar *Eerdere evaluaties*. Daar zie je per evaluatie welke stukken je hebt gebruikt en kun je ze doorzoeken. Ze liggen vast, maar je kunt een stuk bij een andere eerdere evaluatie indelen, het overnemen naar de huidige, of een evaluatie weer openen. (In de code en opslag heet een evaluatie `ronde`.)

## Zo werkt het

1. **Vragenronde**: Claude stelt vragen op basis van de letterlijke LEF-criteria, jouw context en je andere stukken. Met *Doorvragen* krijg je een vervolgronde.
2. **Schrijven**: Claude maakt een eerste versie van je antwoorden. Wat ontbreekt staat er als `[AANVULLEN: …]` of `[BEWIJS OPHALEN: …]` in.
3. **Uitwerken**: in het gesprek ernaast vraag je om aanpassingen. Je ziet elk voorstel als verschil en kiest zelf of je het overneemt.
4. **Beoordelen**: Claude toetst het stuk op de criteria van je doelniveau.
5. **Uploaden**: *Naar Portflow* zet alle stukken van een vaardigheid in de collectie van je evaluatie, met doelen. Wijzig je later iets, dan wordt het een nieuwe versie van hetzelfde bewijs.

## Kosten

De app roept `claude -p` aan met je abonnementslogin. `ANTHROPIC_*`-variabelen worden weggehaald en vóór elke aanroep wordt gecontroleerd dat het echt een abonnementslogin is; anders gebeurt er niets. Gebruik telt mee voor de limieten van je abonnement. Alleen als je zelf *usage credits* aanzet op claude.ai kan er na je limiet iets in rekening worden gebracht.

## Portflow

De koppeling loopt via [portflow-mcp](https://github.com/christianchill/portflow-mcp) (in `vendor/`, MIT, met één toevoeging om collecties aan te maken). Dat is onofficieel en gebruikt de interne API van Portflow, die kan veranderen. Instellen doe je in de app onder Instellingen.

**Koppelen** gaat via een kleine browserextensie (`extensie/`), die je in de app downloadt. Open je Portflow in Canvas, dan geeft de extensie je Portflow-login en portfolio-nummer door aan de app op je eigen computer. Die login werkt 8 uur. De extensie leest alleen pagina's van `drieam.app` en stuurt alleen naar deze app. In elke download zit een eigen sleutel, zodat niemand anders de app aan een ander portfolio kan koppelen.

Zonder extensie kan het ook: plak een gekopieerd verzoek (cURL) uit Portflow, of een Canvas-token als je school dat toestaat. Lukt koppelen helemaal niet, dan download je per vaardigheid een zip om zelf in Portflow te slepen.

De login staat in `~/.portflow-token` (of `~/.canvas-token`), alleen leesbaar voor jou. In Docker is dat het volume `login`.

## Gegevens

Alles staat in `data/` als gewone bestanden, buiten git. Maak daar zelf een back-up van. Verwijderde stukken gaan naar `data/prullenbak`. Bij een vraag aan Claude gaan de tekst van je stukken, je antwoorden en je context mee; bijlagen en tokens niet.

## Ontwikkelen

De tekst-editor staat in `src/editor.js`; na een wijziging daarin bouw je hem met `npm run build`.

`npm test` draait de hele keten met een nagebootste Canvas, Portflow en Claude.
