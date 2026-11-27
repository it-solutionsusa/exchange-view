# Setup

This guide takes you from an empty tenant to a running reader. You need an account that can register applications and grant mail permissions in your Microsoft 365 tenant.

## 1. Create a certificate

The application signs in with a certificate, so no password is ever stored.

```bash
mkdir -p certs
openssl req -x509 -newkey rsa:2048 -sha256 -days 730 -nodes -keyout certs/key.pem -out certs/cert.pem -subj "/CN=Exchange View"
chmod 600 certs/key.pem
```

Print the thumbprint that `config.json` needs:

```bash
openssl x509 -in certs/cert.pem -noout -fingerprint -sha1 | cut -d= -f2 | tr -d ':'
```

`certs/` is excluded from git. Keep `key.pem` on the machine that runs the reader and nowhere else.

## 2. Register the application

1. Open the Microsoft Entra admin center and go to **App registrations**, then **New registration**.
2. Give it a name such as "Exchange View". Choose **Accounts in this organizational directory only**. Leave the redirect address empty.
3. On the new application's **Overview** page, copy the **Application (client) ID** and the **Directory (tenant) ID**.
4. Under **Certificates & secrets**, choose **Certificates**, then **Upload certificate**, and upload `certs/cert.pem`.

## 3. Grant mail access

The reader needs to read and change mail, and to send replies.

### Option A: only the mailboxes you choose (recommended)

Exchange Online can grant an application access to a defined set of mailboxes. In Exchange Online PowerShell:

```powershell
Connect-ExchangeOnline

# Register the application with Exchange. Use the IDs of the ENTERPRISE APPLICATION (service principal).
New-ServicePrincipal -AppId <application-client-id> -ObjectId <enterprise-application-object-id> -DisplayName "Exchange View"

# The mailboxes the reader may open.
New-ManagementScope -Name "Exchange View mailboxes" -RecipientRestrictionFilter "PrimarySmtpAddress -eq 'you@example.com' -or PrimarySmtpAddress -eq 'info@example.com'"

# Read and change mail, and send, in those mailboxes only.
New-ManagementRoleAssignment -App <application-client-id> -Role "Application Mail.ReadWrite" -CustomResourceScope "Exchange View mailboxes"
New-ManagementRoleAssignment -App <application-client-id> -Role "Application Mail.Send" -CustomResourceScope "Exchange View mailboxes"
```

A new assignment can take from a few minutes to two hours to become active. Until then the reader reports that Microsoft refused access to the mailbox.

### Option B: every mailbox in the tenant

Under **API permissions**, add the Microsoft Graph **application** permissions `Mail.ReadWrite` and `Mail.Send`, then choose **Grant admin consent**. This is active within a minute, but it covers every mailbox in the tenant. Use it only where that is acceptable.

Do not combine the two: a tenant-wide permission from Option B overrides the limit from Option A.

## 4. Write config.json

```bash
cp config.example.json config.json
chmod 600 config.json
```

Set `tenant`, `clientId`, `thumbprint`, `keyFile` and `mailboxes`. List your own domains in `ownDomains` so that nobody at your own organisation can be blocked by mistake. The full list of keys is in the [README](../README.md#configuration).

## 5. Start it

```bash
node src/server.mjs
```

Open `http://127.0.0.1:9104/`. If a mailbox shows an error, wait for the permission from step 3 to become active, then reload.

## 6. Reach it from other devices

The reader listens on 127.0.0.1 and has no sign-in page. To use it from another device, place it behind something that authenticates you:

- a VPN that ends on the same machine, or
- a reverse proxy that requires sign-in and forwards to `127.0.0.1:9104`.

The proxy must send the `Host` header `127.0.0.1:9104`. For requests that change something, it must also send the `Origin` header `http://127.0.0.1:9104`, and it should do so only when the browser's own `Origin` matched the proxy's public address. That keeps the reader's cross-site protection intact.

## 7. Run it as a service

Use your platform's service manager so the reader starts at boot and restarts if it stops. A minimal systemd unit:

```ini
[Unit]
Description=Exchange View
After=network-online.target

[Service]
WorkingDirectory=/opt/exchange-view
ExecStart=/usr/bin/node src/server.mjs
Restart=on-failure
User=exchange-view
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=/opt/exchange-view/data

[Install]
WantedBy=multi-user.target
```

## 8. The junk job (optional)

The junk job is off by default because it deletes mail permanently. Before you turn it on, read [What deletes mail](../README.md#what-deletes-mail). To enable it:

```json
"junkJob": { "enabled": true, "intervalMinutes": 15, "graceHours": 24 }
```

List in `noAutoJunk` any mailbox where a misfiled message must never be removed automatically. Everything the job does is written to `data/activity.log`.

## Rotating the certificate

Create a new certificate as in step 1, upload it to the app registration, update `thumbprint` and `keyFile`, restart the reader, then delete the old certificate from the app registration.
