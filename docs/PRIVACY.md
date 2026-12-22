# Defang privacy policy

Defang is a Forge app that runs on Atlassian's infrastructure, inside the Jira site that installs it. It has no servers of its own and makes no calls outside Atlassian: the manifest declares no external egress.

## What Defang stores, and where

Everything is kept in Forge app storage on the installing site. The developer cannot see it.

- **Held items and decisions:** the text an AI agent tried to send, the ticket it was for, why it was held, and who approved or denied it (Atlassian account IDs).
- **What an agent read:** per user, which tickets and pages their agent read through Defang, and distinctive values from them, so a later reply can be checked. This read history expires after four hours.
- **Replies sent through Defang:** a fingerprint of recent public replies to each customer, so a value split across several replies can be noticed.
- **Settings:** your trusted email domains and hosts, and similar options.

## What Defang does not do

- It sends nothing outside your Atlassian site: no analytics, no AI model, no third-party service.
- It does not sell or share data. The developer has no access to your site's app storage.

## Retention and deletion

Read history expires after four hours. Other records stay in your site's app storage until the app is uninstalled; Atlassian then deletes the app's storage under its Forge data policies.

## Contact

Questions: open an issue at https://github.com/benji282007/defang/issues
