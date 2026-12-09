# VPS-Einrichtung: alles in `~/www/kurvenfunk`

Stand: 09.12.2026 – Umzug auf einen neuen VPS (der alte ist nicht mehr erreichbar, es wurden keine Daten übernommen).

## Struktur

```text
~/www/kurvenfunk/
├── dev/        Git-Checkout develop  + .env.dev      → Compose-Projekt kurvenfunk-dev
├── staging/    Git-Checkout main     + .env.staging  → Compose-Projekt kurvenfunk-staging
├── prod/       Git-Checkout main     + .env.prod     → Compose-Projekt kurvenfunk-prod
└── data/
    ├── dev/      postgres, redis, meilisearch, minio, mailpit, backups, logs
    ├── staging/  … dazu releases/
    └── prod/     … dazu bin/ (Rollback, Backup-Skripte), releases/
```

- Jede Umgebung ist ein eigenes Compose-Projekt mit **eigenem Cloudflare-Tunnel**, eigenen Secrets und
  eigenen Daten. Ein- und Ausschalten unabhängig voneinander:
  `docker compose -p kurvenfunk-dev --env-file .env.dev -f compose.yml -f compose.dev.yml stop` bzw. `up -d`.
- Die Compose-Dateien binden die Daten relativ ein (`../data/<env>/…`), die Skripte verwenden
  `/home/ap/www/kurvenfunk/data/<env>`. Früher lagen Code und Daten getrennt unter
  `~/www/kurvenfunk`, `~/www/kurvenfunk-staging`, `~/www/kurvenfunk-production` und `/srv/kurvenfunk`.
- Der Keycloak-Datenbankbenutzer wird beim ersten Start einer leeren Datenbank automatisch angelegt
  (`infrastructure/postgres/initdb/10-keycloak-database.sh`).

## 1. Server (einmalig)

Swap als Polster (der VPS hat sonst keinen):

```bash
sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

## 2. Cloudflare-Tunnel (je Umgebung ein neuer Tunnel)

| Tunnel | Hostname → Service |
| --- | --- |
| `kurvenfunk-dev` | `dev.kurvenfunk.at` → `http://web:3000`, `api-dev.kurvenfunk.at` → `http://api:3000`, `auth-dev.kurvenfunk.at` → `http://keycloak:8080` |
| `kurvenfunk-staging` | `staging.kurvenfunk.at` → `http://web:3000`, `api-staging.kurvenfunk.at` → `http://api:3000`, `auth-staging.kurvenfunk.at` → `http://keycloak:8080` |
| `kurvenfunk-prod` | `kurvenfunk.at` → `http://web:3000`, `api.kurvenfunk.at` → `http://api:3000`, `auth.kurvenfunk.at` → `http://keycloak:8080` |

Bestehende DNS-Einträge überschreibt Cloudflare nicht: Einträge auf `<neue-Tunnel-ID>.cfargotunnel.com`
umstellen, alte Tunnel löschen.

## 3. GitHub-Deploy auf den neuen Server umstellen

Die Workflows verbinden sich per SSH mit dem VPS. Neuen Deploy-Schlüssel **auf dem VPS** erzeugen:

```bash
ssh-keygen -t ed25519 -N '' -C kurvenfunk-deploy -f ~/.ssh/kurvenfunk_deploy
cat ~/.ssh/kurvenfunk_deploy.pub >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys
ssh-keyscan -t ed25519 localhost 2>/dev/null | sed "s/^localhost/<SERVER-IP>/"   # Inhalt für *_SSH_KNOWN_HOSTS
```

In GitHub → Settings → Secrets → Actions für `DEV_`, `STAGING_` und `PRODUCTION_`:
`*_SSH_HOST` (Server-IP), `*_SSH_USER` (`ap`), `*_SSH_PRIVATE_KEY` (Inhalt von `~/.ssh/kurvenfunk_deploy`,
danach die Datei auf dem Server löschen), `*_SSH_KNOWN_HOSTS`. Ohne diesen Schritt versucht GitHub, auf den
alten Server zu deployen.

## 4. Umgebung einrichten (zuerst DEV, dann STAGING, dann PROD)

```bash
mkdir -p ~/www/kurvenfunk
git clone -b develop https://github.com/whiteyOnTheMoon/kurvenfunk.git ~/www/kurvenfunk/dev
cd ~/www/kurvenfunk/dev
bash infrastructure/scripts/setup/vps-environment.sh dev
```

Das Skript legt `../data/dev/…` an und – nur wenn sie fehlt – `.env.dev` (0600): URLs der Umgebung,
zufällige Passwörter/Schlüssel (`prod-env.mjs generate`), Keycloak-Admin-Namen, MinIO-Zugang
(nicht PROD) und den Tunnel-Token (verdeckte Eingabe). Am Ende listet es die Werte, die von außen
kommen und von Hand einzutragen sind (OTS, Mail, Telegram, Impressum; PROD zusätzlich R2).
Eine vorhandene `.env`-Datei wird nie verändert.

Danach deployen:

| Umgebung | Befehl im jeweiligen Checkout |
| --- | --- |
| DEV | `bash infrastructure/scripts/deploy/dev.sh` |
| STAGING | `git clone -b main … ~/www/kurvenfunk/staging`, Setup mit `staging`, dann `bash infrastructure/scripts/deploy/staging.sh` |
| PROD | `git clone -b main … ~/www/kurvenfunk/prod`, Setup mit `prod`, dann Schritte 3–6 aus [`production-readiness.md`](production-readiness.md) und Deploy über den Workflow „Production Deployment“ |

Keycloak-Realm, Clients und Branding richten die vorhandenen Skripte unter
`infrastructure/scripts/keycloak/` ein (siehe [`production-readiness.md`](production-readiness.md), Schritt 3).
Backups: `sudo infrastructure/scripts/backup/install-timer.sh staging|production` im jeweiligen Checkout.
