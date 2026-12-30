# Security Policy

## Local-First Design

TokenWatch is designed to bind to `127.0.0.1` by default and forwards provider credentials directly to upstream APIs without persisting them to disk or sending telemetry anywhere.

## Reporting a Vulnerability

If you discover a security issue (such as credential leakage, path traversal, or SSRF via proxy headers):

1. Please **do not** open a public GitHub issue with exploit details.
2. Use **GitHub Security Advisories** ("Report a vulnerability") on this repository to disclose it privately.
3. Include minimal reproduction steps and affected version.

We aim to acknowledge reports within 48 hours.
