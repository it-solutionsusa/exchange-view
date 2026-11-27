# Changelog

All notable changes to this project are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [1.0.1] - 2026-11-27

### Added

- Status badges in the README: automatic check, provenance (SHA-256 signed and Bitcoin timestamp), and license.
- An automatic check on every push: server syntax, example configuration, no private files tracked, and the signed file list.

## [1.0.0] - 2026-11-27

### Added

- Multi-mailbox reader with folders, unread counts, search and paging.
- All inboxes view, with one button that moves every Inbox message to Deleted Items.
- Reading view in a sandboxed frame, with remote pictures off by default and a dark reading style.
- Reply, reply all, delete, mark unread, attachment download, and "Not junk".
- Sender block list with protected domains and address-only blocking at public mail providers.
- Optional junk job with a grace period, off by default.
- Certificate sign-in to Microsoft Graph, with no stored password.
- Signed and timestamped release manifest in `PROVENANCE/`.
