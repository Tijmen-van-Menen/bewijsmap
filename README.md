# Evydex

**Your evidence, written together.**

A web app to write evidence for LEF (Leveling Education Framework, Open-ICT at Hogeschool Utrecht) together with Claude, and upload it to Portflow per skill. Formerly called *Bewijsmap*.

It uses your own Claude subscription. Run it in one of two ways:

- **Local**: on one computer, no password, reachable only from that computer.
- **Self-hosted**: on a server of your own, behind HTTPS and a password, so you can use it from several devices.

> Unofficial student project. Not affiliated with or endorsed by Hogeschool Utrecht, Drieam (Portflow), Instructure (Canvas) or Anthropic. Use it for your own portfolio and check your school's rules on AI and on tools like this.

## Local: start with Docker

You need [Docker](https://docs.docker.com/get-docker/) and a paid claude.ai subscription.

```bash
git clone https://github.com/Tijmen-van-Menen/evydex.git
cd evydex
docker compose up -d
```

This downloads the newest [release](https://github.com/Tijmen-van-Menen/evydex/releases), for regular (amd64) and ARM computers.

Then log in to Claude once. You get a link to open in your browser and paste the code back:

```bash
docker compose exec app claude auth login
```

Open http://localhost:4317. A short setup helps you connect Portflow, choose a collection and create your evaluation.

In this mode the app is only reachable from your own computer. Your evidence is in the `data/` folder and your logins are in the Docker volume `login`. Stop with `docker compose down`; adding `-v` also deletes your logins.

On Linux the container runs as user 1000. If your own user id differs, make `data/` writable for it: `sudo chown -R 1000 data`.

### Updating

```bash
docker compose pull && docker compose up -d
```

This installs the newest release. To choose a version yourself, put it in `.env`, for example `EVYDEX_VERSION=0.2.0`, and run the same command; going back works the same way. Make a copy of `data/` first if you go back to an older version. The version you're running is shown under *Settings*.

Sometimes a release also changes the compose files; the release notes say so. Then run `git pull` first.

## Local: start without Docker

You need Node 20.11 or newer and [Claude Code](https://code.claude.com), logged in with `claude auth login`.

```bash
npm install && npm start
```

Don't run Docker and `npm start` at the same time: they share a port and the `data/` folder.

## Self-hosted: use it from several devices

The app then runs on one always-on machine, and your devices open it in the browser. Start with these steps on that machine:

```bash
git clone https://github.com/Tijmen-van-Menen/evydex.git
cd evydex
cp .env.example .env
```

Fill in `.env`:

- `PUBLIC_URL`: the exact `https://` address you'll open, without a path.
- `APP_PASSWORD`: at least 12 characters, for example from `openssl rand -base64 24`.

The app refuses to start without a password or without HTTPS. Then choose one of the two options below.

### Option 1: Tailscale (recommended)

Only your own Tailscale devices can reach the app; nothing is open to the internet. [Install Tailscale](https://tailscale.com/download) on the server and your devices, and turn on [HTTPS certificates](https://tailscale.com/kb/1153/enabling-https) for your tailnet.

```bash
docker compose up -d
sudo tailscale serve --bg 4317
```

`tailscale serve status` shows the address, such as `https://my-server.my-tailnet.ts.net`. Use that as `PUBLIC_URL`; after changing `.env`, run `docker compose up -d` again. Don't use `tailscale funnel`, because that makes the app public.

### Option 2: public internet

You need a domain name that points to the server, with ports 80 and 443 open. [Caddy](https://caddyserver.com) takes care of the HTTPS certificate.

Add this line to `.env`:

```
COMPOSE_FILE=compose.yaml:compose.internet.yaml
```

Then start it:

```bash
docker compose up -d
```

Anyone can then reach the login page, so use a long, unique password and keep the server updated. If you don't need this, use Tailscale.

### After either option

1. Log in to Claude once on the server: `docker compose exec app claude auth login`
2. Open your address and log in with your password. A device stays logged in for 90 days.
3. To connect Portflow, download the extension **from the hosted app** and install it on a computer. It is made for that address. Once connected, uploading works from all your devices, including your phone, until the Portflow login expires after 8 hours.

Moving from local to hosted? Stop the local app, copy the contents of its `data/` folder to `data/` on the server, and start there. From then on use only the server, because two copies don't sync.

If the same text is changed on two devices at once, the newest saved text stays and the other version is kept under *Files → Earlier versions*.

Changing `APP_PASSWORD` and restarting logs out every device.

> The app is made for one person. Everyone who logs in sees the same evidence and uses your Claude subscription and Portflow login, so don't share the password. Classmates should run their own copy with their own Claude account.

## How it works

1. **Questions**: Claude asks questions based on the literal LEF criteria, your context and your other evidence. *Ask follow-ups* digs deeper.
2. **Writing**: Claude writes a first draft from your answers. It is told not to invent facts; what's missing is marked as a gap, such as `[AANVULLEN: …]` or `[TO ADD: …]`.
3. **Refining**: ask for changes in the chat next to the document. You can send photos, screenshots, PDFs, Word files and code along; *Use as evidence* turns one into an attachment. Select text in the document, an attachment, the assessment or an answer to comment on exactly that passage. A PDF is shown as real pages; switch between the PDF and its text under *Text*. Claude can also read your other evidence, for instance to check for contradictions, but only changes the item you have open. Type `@` in the chat to point at a specific item, or use *Reference* above the text to link to one; in the PDF that becomes a Portflow link once the other item is uploaded. Every proposal is shown as a diff, and you decide whether it goes in.
4. **Assessing**: Claude checks the evidence against the criteria for your target level. It's an aid; your teacher decides.
5. **Uploading**: *To Portflow* uploads all evidence for a skill to your evaluation's collection, linked to goals. Later changes become a new version of the same evidence.

The app is in English. Claude writes in Dutch by default; switch to English under Settings. The LEF criteria keep their original Dutch wording, because that is what you are assessed on.

### Evaluations

Every evaluation has its own evidence, questions, target levels and Portflow collection. When you start a new one, the previous one moves to *Past evaluations*, where you can see and search what you used each time. Past evidence is locked, but you can copy it to the current evaluation or reopen an evaluation.

## Costs

The app calls `claude -p` with your subscription login. It removes `ANTHROPIC_*` variables and checks before every call that the login really is a subscription; otherwise it does nothing. Usage counts towards your subscription limits. You can only be charged beyond that if you turned on *usage credits* on claude.ai yourself.

## Portflow

The connection uses [portflow-mcp](https://github.com/christianchill/portflow-mcp) (in `vendor/`, MIT, with one addition to create collections). It is unofficial and relies on Portflow's internal API, which can change without notice.

**Connecting** works through a small browser extension (`extension/`) that you download from the app. When you open Portflow in Canvas, the extension passes your Portflow login and portfolio id to your own app. That login lasts 8 hours. The extension only reads pages on `drieam.app` and only sends to this app. Every download contains its own key, so nobody else can connect your app to a different portfolio. It belongs to the address you downloaded it from: if Evydex moves, for example from localhost to a server, remove the extension and download it again there. Click the extension's icon to see whether it works; it can also send the login through a tab.

Without the extension you can paste a copied request (cURL) from Portflow, or a Canvas access token if your school allows those. If connecting doesn't work at all, download a zip per skill and drag the files into Portflow yourself.

The login is stored in `~/.portflow-token` (or `~/.canvas-token`), readable only by you. In Docker that's inside the `login` volume.

## Your data

Everything is stored as plain files in `data/`, outside git. Make your own backups. Deleted evidence moves to `data/prullenbak`. When you ask Claude something, the text of your evidence (in the chat also your other evidence), your answers, your context and the files you send in the chat are sent along; attachments under *Files* and your tokens are not.

## Development

Hosted mode is enabled by `PUBLIC_URL` and `APP_PASSWORD`; see `lib/auth.js`.

`npm test` runs the whole chain with a mock Canvas, Portflow and Claude. The text editor lives in `src/editor.js`; after changing it, build it with `npm run build`.

Stored keys, folder names and API routes are partly Dutch (`ronde` = evaluation, `vragen` = questions). Renaming them would break existing data.

To build the Docker image from your own copy: `docker compose -f compose.yaml -f compose.build.yaml up -d --build`.

### Releasing

```bash
npm version minor && git push --follow-tags
```

Use `patch` for small fixes. The tag (such as `v0.2.0`) makes GitHub Actions run all tests, build and check the image for amd64 and ARM, publish it to `ghcr.io/tijmen-van-menen/evydex` and create a release. If a test fails, nothing is published.

## License

[MIT](LICENSE). The bundled portflow-mcp has its own [MIT license](vendor/portflow-mcp/LICENSE). PDFs are shown with [pdf.js](https://mozilla.github.io/pdf.js/) ([Apache 2.0](public/pdfjs/LICENSE); fonts and decoders have their own licenses in the same folder). The LEF criteria in `lib/lef.json` come from [lef.hu.nl](https://lef.hu.nl) and belong to their authors; they are not covered by this license.
