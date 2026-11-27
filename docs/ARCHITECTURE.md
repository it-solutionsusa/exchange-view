# Architecture

## Components

```
Browser  ->  your VPN or authenticating proxy  ->  Exchange View (127.0.0.1)  ->  Microsoft Graph
                                                          |
                                                    data/ (block list, not-junk list, activity log)
```

- **`src/server.mjs`**: one Node.js process, built-in modules only. It serves the page, exposes a small JSON interface to it, and calls Microsoft Graph.
- **`public/index.html`**: the whole interface in one file, with no external scripts, fonts or style sheets.
- **`data/`**: created at first start. It holds `blocklist.json`, `notjunk.json` and `activity.log`. No mail is stored on disk.

## Sign-in to Microsoft

The server uses the OAuth 2.0 client credentials flow with a certificate. It builds a short-lived signed assertion (RS256) with the private key and exchanges it for an access token. The token is kept in memory only and renewed before it expires. There is no client secret and no user password anywhere in the system.

## Requests

The page calls the server, and the server calls Graph. The browser never receives a Microsoft token.

Every request is checked in this order:

1. **Host**: the `Host` header must be the server's own loopback address. Anything else is answered with 421. This stops DNS rebinding.
2. **Origin** (for requests that change something): the `Origin` header must be the server's own origin, or the request is refused with 403. This stops cross-site request forgery.
3. **Mailbox**: the mailbox must be one of those in `config.json`.
4. **Identifiers**: message, folder and attachment IDs must match a strict pattern before they are placed in a Graph address.

## Showing a message safely

Email is untrusted content, so a message is never placed in the page itself.

- It is rendered inside an `iframe` with the `sandbox` attribute. Scripts, forms and plugins cannot run.
- Before rendering, `script`, `iframe`, `object`, `embed`, `form`, `meta`, `link` and `base` elements are removed.
- The frame has its own Content Security Policy. Remote pictures are blocked until you choose **Show pictures**, which prevents tracking pixels from reporting that you opened the message.
- Links open in a new tab with `noopener noreferrer`.

The page itself is served with a Content Security Policy of `default-src 'none'`, with only what the interface needs added back, and with `X-Frame-Options: DENY`.

## Blocking

A blocked sender is stored in `data/blocklist.json` as an address or a domain.

- Domains in `ownDomains` and `neverBlock` can never be blocked.
- At public mail providers only the single address is blocked, never the provider.
- When a sender is blocked, their mail is permanently deleted from Inbox, Junk Email and Deleted Items in every mailbox.

The list is enforced by the reader. It does not create rules in Exchange, so mail from a blocked sender is still delivered and is removed on the next junk job run or the next block action.

## The junk job

When enabled, the job runs on a timer. For each mailbox not listed in `noAutoJunk` it reads Junk Email and, for each message older than the grace period:

1. skips it if the sender was marked "Not junk";
2. reads the `Authentication-Results` header that Microsoft added;
3. if the sender passed DMARC, adds the sender to the block list;
4. permanently deletes the message.

A message that failed authentication is deleted but its apparent sender is not blocked, because that sender was forged. The job then deletes any mail from blocked senders. Each step is logged.

## Design choices

- **No dependencies.** Nothing to audit beyond this repository and Node.js itself, and no supply chain to keep patched.
- **Loopback only, no built-in sign-in.** Authentication belongs in one place, in front of the service, where it can be done properly. A second, weaker sign-in inside the application would add risk, not remove it.
- **No mail on disk.** Messages are fetched when you open them and are not cached.
- **Destructive actions are explicit.** The junk job is off by default, and clearing all inboxes moves mail to Deleted Items instead of destroying it.
