# iOS advertising and support decision

Status: 10 August 2026. This is an engineering/app-review assessment, not legal advice.

## Version 1 decision

The first native release uses only the injected `ResultAdProvider` interface with `HouseAdProvider`:

- bundled text only; no SDK, WebView, script, request, identifier or tracking domain;
- shown only after an actual UI result;
- never on the home/catalog/input screen, as an interstitial, in an intent, snippet or extension;
- fixed reserved result placement with a clear `Anzeige / Ad` label and a report/contact action;
- a discreet, non-payment support hint that asks users only to recommend the app;
- no file name, tool input or result data enters the provider.

This keeps the present App Privacy answer at “Data Not Collected” because Apple says data processed only on-device is not collected. See [App Privacy Details](https://developer.apple.com/app-store/app-privacy-details/).

## Why EthicalAds is not integrated

Apple does not certify or document EthicalAds as a provider. Official Apple sources therefore cannot establish that its native or WebView data flow is acceptable. [Guideline 2.5.18](https://developer.apple.com/app-store/review/guidelines/) additionally requires ad suitability for the age rating, in-app visibility of targeting inputs and a way to report inappropriate ads; ads may not appear in extensions. The developer remains responsible for every SDK and third party described in the privacy policy.

Before any EthicalAds code or contract, obtain written answers for:

- every transmitted field, including IP address, User-Agent, locale, referrer, identifiers and request metadata;
- retention, logs and recipients;
- cross-app/cross-site linking, measurement and data-broker use;
- an explicit fingerprinting prohibition;
- cookies, local storage, tracking domains and SDK/privacy-manifest contents;
- the exact contextual keywords and how they are shown to the user in-app;
- age/creative filtering and a working inappropriate-ad report flow;
- deletion/withdrawal behavior and required policy/consent wording.

Without those facts, the App Privacy label, privacy policy, ATT status and user-consent design cannot be completed truthfully.

## Permitted technical options

| Option | ATT | Privacy/Review impact | Decision |
| --- | --- | --- | --- |
| Bundled house or approved sponsor creative | No network and no ATT | No collection; still label clearly, offer reporting, and answer the current age-rating advertising questions conservatively | Implemented provider baseline |
| Verified contextual remote ad | Usually no ATT only if there is truly no cross-company linking, IDFA, broker sharing or fingerprinting | Disclose real network/advertising data and purposes, privacy policy, any legally required consent/withdrawal, targeting explanation and report flow | Requires Patrick’s explicit approval plus vendor evidence |
| Behavioral/cross-company measurement | ATT before tracking; `NSUserTrackingUsageDescription`; refusal cannot reduce core functionality | “Used to Track” label, tracking domains/manifests and substantially larger compliance surface | Not recommended for WITHOUT. |

Apple’s [User Privacy and Data Use](https://developer.apple.com/app-store/user-privacy-and-data-use/) explains when ATT applies and prohibits fingerprinting regardless of permission. No ATT prompt does **not** remove other disclosure or consent duties.

## Support and payment links

The native binary includes no direct PayPal or external payment call to action. Its currently linked web privacy/imprint pages still expose the website footer, including a PayPal destination, so those URLs must be replaced by native-app-specific pages without telemetry or payment CTA before TestFlight. Apple explicitly allows an In-App Purchase tip to the developer under [Guideline 3.1.1](https://developer.apple.com/app-store/review/guidelines/). A PayPal “support” link is not expressly review-safe across storefronts based only on Apple’s documentation. If Patrick later wants financial support, choose one of these after explicit approval:

1. a StoreKit consumable tip with no feature attached; or
2. written App Review clarification for a completely optional person-to-person gift before exposing an external link.

No tool, content or service may be conditioned on a tip.

## Decision gates

- [x] Provider boundary exists; v1 is local house ad only.
- [x] No remote-ad dependency, publisher ID, ATT description or tracking domain is present.
- [x] No direct PayPal/payment link exists in the native binary.
- [ ] Replace the provisional web policy/imprint URLs before TestFlight; their current footer contains a PayPal link.
- [ ] Patrick approves whether the App Store build should retain the house-ad slot.
- [ ] If a paid sponsor is used, approve creative, age suitability, report process and App Store age-rating answer.
- [ ] If EthicalAds remains desired, complete the vendor questionnaire and privacy/legal review first.
- [ ] Re-run archive privacy report and App Privacy answers after any provider change.
