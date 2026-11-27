# Exchange View

[![check](https://github.com/it-solutionsusa/exchange-view/actions/workflows/check.yml/badge.svg)](https://github.com/it-solutionsusa/exchange-view/actions/workflows/check.yml) [![Provenance](https://img.shields.io/badge/provenance-SHA--256%20signed%20%2B%20Bitcoin%20timestamp-f7931a)](PROVENANCE/README.md) [![License: MIT](https://img.shields.io/badge/license-MIT-c9a85a)](LICENSE)

A private, self-hosted web reader for Microsoft 365 (Exchange Online) mailboxes.

Exchange View shows several mailboxes in one dark, quiet interface. It runs as a single Node.js process with no dependencies, signs in to Microsoft Graph with a certificate, and listens on the loopback interface only.

![All inboxes with a message open](docs/images/all-inboxes.png)

The screenshots show fictional demo data.

## Features

- **All inboxes:** the newest Inbox mail of every configured mailbox in one list, newest first.
- **Per-mailbox folders:** Inbox, Drafts, Sent Items, Junk Email, Deleted Items, Archive and any custom folders, with unread counts.
- **Reading view:** every message is shown in a locked frame. Scripts never run, remote pictures stay off until you ask, and a dark reading style replaces the sender's colours (the original is one click away).
- **Actions:** reply, reply all, delete, mark unread, move Junk back to the Inbox, download attachments, search a folder.
- **Sender blocking:** block an address, or the address and its whole domain. Mail from blocked senders is permanently deleted. Your own domains and major providers are protected, and at public mail providers only the single address is blocked.
- **Clear all inboxes:** one button moves every Inbox message to Deleted Items, after a confirmation that shows the count per mailbox.
- **Optional junk job:** blocks senders that Microsoft verified and filed as Junk, then deletes the Junk. It is off by default.

![Message list](docs/images/message-list.png)

## Requirements

- Node.js 20 or later. No packages to install.
- A Microsoft 365 tenant where you can register an application and grant it mail permissions.
- A certificate and private key for that application.

## Quick start

```bash
git clone https://github.com/it-solutionsusa/exchange-view.git
cd exchange-view
cp config.example.json config.json
```

Fill in `config.json` as described in [docs/SETUP.md](docs/SETUP.md), then start it:

```bash
node src/server.mjs
```

Open `http://127.0.0.1:9104/`.

## Configuration

`config.json` sits in the project root. Set `EXCHANGE_VIEW_CONFIG` to use a file elsewhere.

| Key | Required | Meaning |
|---|---|---|
| `tenant` | yes | Tenant ID or primary domain of the Microsoft 365 tenant |
| `clientId` | yes | Application (client) ID of the app registration |
| `thumbprint` | yes | SHA-1 thumbprint of the certificate, as hex without colons |
| `keyFile` | yes | Path to the certificate's private key in PEM format |
| `mailboxes` | yes | Mailboxes to show, in display order |
| `ownDomains` | no | Your own domains. Senders there can never be blocked |
| `neverBlock` | no | Domains that can never be blocked. Defaults to a short list of major providers |
| `noAutoJunk` | no | Mailboxes the junk job must never touch |
| `junkJob` | no | `enabled` (default `false`), `intervalMinutes` (15), `graceHours` (24) |
| `port` | no | Loopback port. Default 9104 |
| `brand` | no | Name shown in the top bar |
| `dataDir` | no | Where the block list, the "not junk" list and the activity log are kept. Default `data` |

Relative paths are resolved from the folder that holds `config.json`.

## Security model

Exchange View has no sign-in page of its own. It accepts connections from the same machine only and refuses any request whose `Host` header is not its loopback address. To reach it from another device, put an authenticated reverse proxy or a VPN in front of it. Never expose the port directly.

Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the full design and [SECURITY.md](SECURITY.md) for how to report a problem.

## What deletes mail

| Action | Effect |
|---|---|
| Delete (one message) | Moved to Deleted Items. Deleting from Deleted Items is permanent |
| Delete all (All inboxes) | Every Inbox message is moved to Deleted Items |
| Block a sender | That sender's mail is permanently deleted from Inbox, Junk Email and Deleted Items in every mailbox |
| Junk job, when enabled | Junk older than the grace period is permanently deleted, and verified Junk senders are blocked |

Permanent deletion cannot be undone.

## Verifying this release

Every file in a release is fingerprinted, the list is signed, and the signature time is anchored in the Bitcoin blockchain. See [PROVENANCE/README.md](PROVENANCE/README.md), or run:

```bash
bash PROVENANCE/verify.sh
```

## Documentation

- [Setup](docs/SETUP.md): app registration, certificate, permissions, running as a service
- [Architecture](docs/ARCHITECTURE.md): components, data flow, security decisions
- [HTTP interface](docs/API.md): the endpoints the page uses
- [Changelog](CHANGELOG.md)

## License

MIT. Copyright (c) 2026 Ioannis Alexander Konstas. See [LICENSE](LICENSE).
