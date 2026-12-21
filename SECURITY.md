# Security Policy

OneBag runs locally in your browser and interacts with arbitrary shopping websites, so security and privacy are core priorities.

## Supported Versions

| Version | Supported |
| --- | --- |
| `main` (`0.1.x`) | Yes |

## Reporting a Vulnerability

Please **do not** report security vulnerabilities (XSS, injection, unsafe URL handling, extension message privilege escalation, or PII leaks) in public GitHub issues.

Instead, report them privately via **GitHub Private Vulnerability Reporting** (`Security` tab → **Report a vulnerability**) on this repository.

Please include:
- A clear description of the vulnerability and impact
- Steps to reproduce (and a sanitized HTML/JSON sample if relevant)
- Browser version and extension commit/version

We aim to acknowledge reports within **72 hours** and share a fix plan as quickly as possible.

## Security Principles

- Strict URL sanitization (`safeHttpUrl()`) on external links and imported backups.
- No `innerHTML` with untrusted site data inside content scripts or Shadow-DOM toasts.
- Only whitelisted cart-mutation fields are relayed from `world: "MAIN"` (cookies, headers, and PII are stripped).
- API keys are stripped from exported JSON backups.
