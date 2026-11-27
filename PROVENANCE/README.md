# Provenance

Proof of authorship and integrity for this release of Exchange View.

| Item | Value |
|---|---|
| Release | 1.0.1 |
| Author | Ioannis Alexander Konstas |
| Files fingerprinted | 17 (every file in the release outside this folder) |
| SHA256SUMS SHA-256 | `3a883ca2a16f6b087e438bcc55c38cc6259e088c839209acaa6eb33b68e77efc` |
| Signed with | IT Solutions USA Code Signing certificate (serial `096BA77BAC684500AB915CCEAA808817CB43411E`), issued by I.T. Solutions USA Local Root CA |
| Timestamp | OpenTimestamps, submitted on 27 November 2026 and anchored in the Bitcoin blockchain |

## Quick check (one command)

```bash
bash PROVENANCE/verify.sh
```

Run it from the root of a clone. Every line shows a green **PASS** when this copy is the original signed release, followed by the signer and the SHA-256 of the signed manifest. Any changed file shows a red **FAIL**.

## Verify step by step

```bash
# 1. every file matches its fingerprint
shasum -a 256 -c PROVENANCE/SHA256SUMS
# 2. the signing certificate chains to the root certificate
openssl verify -no_check_time -CAfile PROVENANCE/root-ca.pem PROVENANCE/signer-cert.pem
# 3. the manifest was signed with that certificate's key
openssl dgst -sha256 -verify PROVENANCE/signer-public-key.pem -signature PROVENANCE/SHA256SUMS.sig PROVENANCE/SHA256SUMS
# 4. the manifest existed at the time recorded in Bitcoin (pip install opentimestamps-client)
ots verify PROVENANCE/SHA256SUMS.ots
```

## What each file is

| File | Purpose |
|---|---|
| `SHA256SUMS` | The SHA-256 fingerprint of every released file |
| `SHA256SUMS.sig` | The signature over that list |
| `SHA256SUMS.ots` | The OpenTimestamps proof that the list existed at the recorded time |
| `signer-cert.pem`, `signer-public-key.pem` | The signing certificate and its public key |
| `root-ca.pem` | The root certificate that issued the signing certificate |
| `verify.sh` | Runs all the checks above |

## About the timestamp

A new timestamp is first held by public calendar servers and is written into a Bitcoin block a few hours later. Until then `ots verify` reports it as pending. Once the block is mined, `ots upgrade PROVENANCE/SHA256SUMS.ots` completes the proof file so that it can be checked against Bitcoin alone.

The root certificate is a private root, not one that browsers trust by default. The signature proves that the files match the list signed by the holder of that key; the Bitcoin timestamp proves when.
