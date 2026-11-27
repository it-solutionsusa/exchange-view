# Security policy

## Supported versions

The latest release receives security fixes.

## Reporting a vulnerability

Please do not open a public issue for a security problem. Use GitHub's private reporting instead: open the repository's **Security** tab and choose **Report a vulnerability**.

Include what you found, how to reproduce it, and the version or commit you tested. You will get an acknowledgement, and a fix or an explanation will follow.

## Scope

Exchange View is designed to be reached only through the loopback interface, behind a reverse proxy or VPN that you operate and that authenticates users. Reports that depend on exposing its port directly to a network are out of scope, because the documentation tells operators never to do that.

## Handling secrets

The repository contains no credentials. `config.json`, private keys, the block list and the activity log are excluded by `.gitignore`. If you fork this project, keep them out of your commits.
