# HTTP interface

The page in `public/index.html` uses these endpoints. They are an internal interface between the page and the server, not a public API, and may change between versions.

All responses are JSON unless noted. `box` is always one of the configured mailboxes.

## Reading (GET)

| Path | Parameters | Returns |
|---|---|---|
| `/` | | The page (HTML) |
| `/api/boxes` | | Mailboxes, last junk job result, display name |
| `/api/allinbox` | | Newest 50 Inbox messages of each mailbox, merged newest first, with a count per mailbox |
| `/api/folders` | `box` | Folders with unread and total counts |
| `/api/messages` | `box`, `folder`, `skip`, `q` | 50 messages of a folder, or search results |
| `/api/message` | `box`, `id` | One message with body and attachment list. Marks it read |
| `/api/attachment` | `box`, `id`, `att` | The attachment (binary download) |

## Changing (POST)

Each request needs the `Origin` header of the server's own origin and a JSON body.

| Path | Body | Effect |
|---|---|---|
| `/api/delete` | `box`, `id` or `ids`, `forever` | Moves to Deleted Items, or deletes permanently when `forever` is true |
| `/api/emptyinboxes` | `confirm: "DELETE ALL INBOX MAIL"` | Moves every Inbox message in every mailbox to Deleted Items |
| `/api/read` | `box`, `id`, `read` | Marks read or unread |
| `/api/notjunk` | `box`, `id` | Moves a Junk message to the Inbox and remembers the sender as safe |
| `/api/reply` | `box`, `id`, `text`, `all` | Sends a reply, or a reply to all |
| `/api/block` | `box`, `id`, `mode` | Blocks the sender (`address`, `domain` or `both`) and deletes their mail |
| `/api/job` | | Runs the junk job now, if it is enabled |

## Errors

| Status | Meaning |
|---|---|
| 400 | A parameter is missing or malformed, or the mailbox is not configured |
| 403 | Wrong `Origin`, or Microsoft refused access to the mailbox |
| 421 | Wrong `Host` header |
| 500 | Microsoft Graph returned an error; the message is passed through |
