# Bewijsmap

A local web app to write evidence for LEF (Leveling Education Framework, Open-ICT at Hogeschool Utrecht) together with Claude, and upload it to Portflow per skill. *Bewijsmap* is Dutch for "evidence folder".

It runs on your own computer and uses your own Claude subscription. There is no hosted version.

> Unofficial student project. Not affiliated with or endorsed by Hogeschool Utrecht, Drieam (Portflow), Instructure (Canvas) or Anthropic. Use it for your own portfolio and check your school's rules on AI and on tools like this.

## Start with Docker

You need [Docker](https://docs.docker.com/get-docker/) and a paid claude.ai subscription.

```bash
git clone https://github.com/Tijmen-van-Menen/bewijsmap.git
cd bewijsmap
docker compose up -d --build
```

Then log in to Claude once. You get a link to open in your browser and paste the code back:

```bash
docker compose exec app claude auth login
```

Open http://localhost:4317. A short setup helps you connect Portflow, choose a collection and create your evaluation.

The app is only reachable from your own computer. Your evidence is in the `data/` folder and your logins are in the Docker volume `login`. Stop with `docker compose down`; adding `-v` also deletes your logins.

On Linux the container runs as user 1000. If your own user id differs, make `data/` writable for it: `sudo chown -R 1000 data`.

Update:

```bash
git pull && docker compose up -d --build
```

## Start without Docker

You need Node 20.11 or newer and [Claude Code](https://code.claude.com), logged in with `claude auth login`.

```bash
npm install && npm start
```

Don't run Docker and `npm start` at the same time: they share a port and the `data/` folder.

## How it works

1. **Questions**: Claude asks questions based on the literal LEF criteria, your context and your other evidence. *Ask follow-ups* digs deeper.
2. **Writing**: Claude writes a first draft from your answers. It is told not to invent facts; what's missing is marked as a gap, such as `[AANVULLEN: …]` or `[TO ADD: …]`.
3. **Refining**: ask for changes in the chat next to the document. Every proposal is shown as a diff, and you decide whether it goes in.
4. **Assessing**: Claude checks the evidence against the criteria for your target level. It's an aid; your teacher decides.
5. **Uploading**: *To Portflow* uploads all evidence for a skill to your evaluation's collection, linked to goals. Later changes become a new version of the same evidence.

The app is in English. Claude writes in Dutch by default; switch to English under Settings. The LEF criteria keep their original Dutch wording, because that is what you are assessed on.

### Evaluations

Every evaluation has its own evidence, questions, target levels and Portflow collection. When you start a new one, the previous one moves to *Past evaluations*, where you can see and search what you used each time. Past evidence is locked, but you can copy it to the current evaluation or reopen an evaluation.

## Costs

The app calls `claude -p` with your subscription login. It removes `ANTHROPIC_*` variables and checks before every call that the login really is a subscription; otherwise it does nothing. Usage counts towards your subscription limits. You can only be charged beyond that if you turned on *usage credits* on claude.ai yourself.

## Portflow

The connection uses [portflow-mcp](https://github.com/christianchill/portflow-mcp) (in `vendor/`, MIT, with one addition to create collections). It is unofficial and relies on Portflow's internal API, which can change without notice.

**Connecting** works through a small browser extension (`extension/`) that you download from the app. When you open Portflow in Canvas, the extension passes your Portflow login and portfolio id to the app on your own computer. That login lasts 8 hours. The extension only reads pages on `drieam.app` and only sends to this app. Every download contains its own key, so nobody else can connect your app to a different portfolio.

Without the extension you can paste a copied request (cURL) from Portflow, or a Canvas access token if your school allows those. If connecting doesn't work at all, download a zip per skill and drag the files into Portflow yourself.

The login is stored in `~/.portflow-token` (or `~/.canvas-token`), readable only by you. In Docker that's inside the `login` volume.

## Your data

Everything is stored as plain files in `data/`, outside git. Make your own backups. Deleted evidence moves to `data/prullenbak`. When you ask Claude something, the text of your evidence, your answers and your context are sent along; attachments and tokens are not.

## Development

`npm test` runs the whole chain with a mock Canvas, Portflow and Claude. The text editor lives in `src/editor.js`; after changing it, build it with `npm run build`.

Stored keys, folder names and API routes are partly Dutch (`ronde` = evaluation, `vragen` = questions). Renaming them would break existing data.

## License

[MIT](LICENSE). The bundled portflow-mcp has its own [MIT license](vendor/portflow-mcp/LICENSE). The LEF criteria in `lib/lef.json` come from [lef.hu.nl](https://lef.hu.nl) and belong to their authors; they are not covered by this license.
