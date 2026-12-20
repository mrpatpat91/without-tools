# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability, CSP bypass, privacy leak, or unexpected outbound network request in **WITHOUT.**, please report it privately:

- **Email:** hello@without.tools

Please include:
- A clear description of the issue and affected tool/route
- Steps to reproduce (and a minimal sample file if safe)
- Browser and OS version

We aim to acknowledge reports within 48 hours and address confirmed issues promptly.

## Scope & Architecture

WITHOUT. runs strictly client-side with a self-only Content Security Policy (`default-src 'self'`). Any outbound request to a third-party domain, unexpected file upload, or CSP violation is treated as a high-priority bug.
