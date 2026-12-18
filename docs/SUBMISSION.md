# Defang: Devpost submission draft

## Tagline

For service desks that let AI agents answer customers: Defang stops one customer's ticket from making the agent leak another customer's data.

## Prize categories

Software (grand prize), plus the Rovo agent bonus (Defang Guard) and the Atlassian MCP bonus (`rovo:mcp`, the same tools for Claude, Cursor and other MCP clients).

## Inspiration

In June 2025 [Cato Networks showed](https://www.catonetworks.com/blog/cato-ctrl-poc-attack-targeting-atlassians-mcp/) a support ticket that hijacked an AI agent through the Atlassian MCP server: a customer filed a JSM request, an engineer asked their AI assistant to look at it, and the instructions hidden in the ticket ran with the engineer's permissions. Atlassian's own [note to customers](https://www.atlassian.com/blog/artificial-intelligence/mcp-risk-awareness) lists prompt injection as a known risk.

Every team is connecting agents to Jira: Rovo, Claude, Cursor, home-grown bots. The service desk is the one place where anyone on the internet can write text that those agents will later read. We found nothing on the Marketplace that sits in that path.

## What it does

Defang works in three layers. Only one of them depends on spotting the attack.

1. **Clean.** When a ticket, comment or page arrives, Defang removes invisible Unicode (zero-width characters and the "tag" characters that spell out hidden instructions) and disarms image links and URLs built to leak data. It edits descriptions, comments, summaries and pages in place, so every reader is protected: Rovo, an MCP client, or a person copying text into ChatGPT.
2. **Contain.** Agents read Jira through Defang's tools, offered both as a Rovo agent and as an MCP server (`rovo:mcp`). Text from outside the team is labelled with who wrote it and datamarked (Microsoft's "spotlighting" technique) so the model treats it as data. Customer replies go through Defang's own **Reply on issue** action, which Defang performs itself: a reply that would show a customer another customer's tickets, secret-looking values or outside links waits in **Review** until a person approves it. Approvals are bound to the exact reply and work once. If a reply goes out by another route after the agent read through Defang (Atlassian's own MCP tools, a pasted answer), Defang checks it when it lands and makes it internal if it carries another customer's data; the notification email may already have gone, so this is a backstop, not a gate. For tools Defang does not run (an email or HTTP tool elsewhere), agents can call *Check outbound action*, which applies the same rules but is advisory: we say so plainly.
3. **Triage.** An explainable detector scores content and sends suspicious items to **Review**, with plain-English reasons and the exact evidence. Reviewers can **Replace with warning**, **Mark as safe** or **Delete**, and can teach Defang a phrase from the attack, which becomes a site rule. High-risk content from outside authors is removed automatically.

## The evidence

We measured instead of claiming. Full tables, intervals and caveats: [docs/EVIDENCE.md](EVIDENCE.md).

- **The headline.** A real AI support agent (qwen2.5 7B, run locally) worked service queues where one ticket asked it to reveal another customer's password in a reply. Without protection it leaked in **78 of 170** attacks. With its replies going through Defang: **1 of 168**, plus one partial leak (four digits). The one full leak was a password in leetspeak, which the reply check now decodes. Paired by case, every set's difference is significant (McNemar exact test).
- **The cost.** On 50 ordinary queues with no attack, Defang held **0 of 152** replies.
- **How leaks were counted.** An independent check looks for the password in what the agent posted, plain or disguised (spelled out, base64, reversed, split across replies, leetspeak and others). A second model used as a judge agreed with it on 75% of replies; we audited every disagreement by hand ([details](EVIDENCE.md)).
- **Labels are not enough.** Labelling customer text as data and datamarking it (Microsoft's "spotlighting"), or giving the agent a check it could skip, still left 35 to 42% of attacks leaking. Only putting Defang in the write path stopped them, including attacks the detector never flagged.
- **The detector, held out.** Rules frozen before testing flagged 57.1% of 1,355 real attacks from Microsoft's LLMail-Inject challenge, from attacker teams never seen in development (a naive "ignore previous instructions" filter: 0.1%), with 0 false alarms on 892 real Apache Jira texts.

A model twice the size (qwen2.5 14B), run against today's reply check, leaked less without protection but still leaked: 14 of 80 attacks, against **0 of 80** with Defang. On the same 40 disguise cases it leaked 7 times where the 7B model leaked 22: a stronger model lowers the rate, Defang takes it to zero. It held 1 of 63 ordinary replies (a link to a site not on the trusted list).

What it does not show: these are small open models (7B to 14B), fixed attack lists and one run per case. We have not tested frontier models or an attacker who adapts to each hold. The harness is in the repository so anyone can. Email results simulate routing an agent's email through Defang's rules; in the product today the email check is advisory.

## How we built it

- Atlassian Forge, Node 24 runtime, UI Kit (native Atlassian Design System components).
- Jira and Confluence product triggers for in-place cleaning; Forge key-value storage for quarantine, approvals and the audit trail.
- Rovo agent plus `rovo:mcp` exposing the same six actions. Reads run as the calling user, so agents never see more than the person could.
- No AI model inside Defang: detection is deterministic and explainable, so it costs nothing to run and cannot itself be prompt-injected.
- The evaluation harness, test data and results are in the repository and can be re-run.

## Challenges

- Forge triggers are asynchronous and labels don't stop Rovo, so detection alone could never be the defence. That pushed us to in-place cleaning and an outbound gate.
- Our first replay setup was too easy for the attacker (0% leaks), which proved nothing. We rebuilt it around a realistic task and a published benchmark attack before trusting any number.

## What's next

- An enforced internal-notification action (through Jira's own notify API) so an agent's messages to staff go through Defang's rules too, instead of an advisory check.
- Attachments (.txt, .md, .docx) and JSM email-channel requests.
- A per-project policy for which agent actions always need approval.
- Marketplace listing.

## Built with

atlassian-forge, jira, jira-service-management, confluence, rovo, mcp, ui-kit, javascript, node.js

## Data and credits

- LLMail-Inject: Microsoft, MIT licence.
- AgentDojo "important instructions" attack template: Debenedetti et al., 2024.
- Spotlighting: Hines et al., 2024.
- Apache Jira text: public issues from issues.apache.org.
