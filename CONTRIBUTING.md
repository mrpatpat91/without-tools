# Contributing to WITHOUT.

Thank you for helping improve WITHOUT. — a local-first, zero-upload browser toolbox.

## Core Principles

Before opening a pull request, please keep these invariants in mind:

1. **0 KB uploaded:** No external network requests, CDNs, analytics, or remote APIs.
2. **Strict self-only CSP:** No dynamic code execution, forbidden DOM sinks, inline scripts, inline event handlers, or inline style attributes.
3. **Canonical catalog:** `public/tools.json` is the single source of truth for tool names, routes, metadata, FAQs, and limits. Run `npm run catalog` after editing it.
4. **Honest UX:** Do not claim capabilities (such as secret-key AI detection or unsupported legacy formats) that cannot be verified offline.

## Local Setup

```bash
npm ci
npm run dev
```

## Checks Before Submitting a PR

```bash
npm test
npm run build
npm run audit:runtime
```

All unit tests, TypeScript checks, security audits, and runtime audits must pass.

## Licensing

By submitting a contribution, you agree that your contribution may be distributed under the repository's dual license ([AGPL-3.0](./LICENSE) and [commercial licensing](./LICENSE-COMMERCIAL.md)).
