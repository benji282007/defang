# Defang: Devpost submission draft

## Tagline

Stops text written by outsiders from taking over the AI agents that read your Jira, service desk and Confluence.

## Inspiration

In 2025 Cato Networks showed a support ticket that hijacked an AI agent through the Atlassian MCP server: a customer filed a JSM request, an engineer asked their AI assistant to look at it, and the instructions hidden in the ticket ran with the engineer's permissions. Atlassian's own MCP documentation now warns that prompt injection is a known risk.

Every team is connecting agents to Jira: Rovo, Claude, Cursor, home-grown bots. The service desk is the one place where anyone on the internet can write text that those agents will later read. Nothing on the Marketplace sits in that path.

## What it does

Defang works in three layers. Only one of them depends on spotting the attack.

1. **Clean.** When a ticket, comment or page arrives, Defang removes invisible Unicode (zero-width characters and the "tag" characters that spell out hidden instructions) and disarms image links and URLs built to leak data. It edits the content in place, so every reader is protected: Rovo, an MCP client, or a person copying text into ChatGPT.
2. **Contain.** Agents read Jira through Defang's tools, offered both as a Rovo agent and as an MCP server (`rovo:mcp`). Text from outside the team is labelled with who wrote it and datamarked (Microsoft's "spotlighting" technique) so the model treats it as data. Customer replies go through Defang's own **Reply on issue** action, which Defang performs itself: a reply that would show a customer another customer's tickets, secret-looking values or outside links waits in **Review** until a person approves it. Approvals are bound to the exact reply and work once. If a reply goes out by another route after the agent read through Defang (Atlassian's own MCP tools, a pasted answer), Defang checks it when it lands and makes it internal if it carries another customer's data; the notification email may already have gone, so this is a backstop, not a gate. For tools Defang does not run (an email or HTTP tool elsewhere), agents can call *Check outbound action*, which applies the same rules but is advisory: we say so plainly.
3. **Triage.** An explainable detector scores content and sends suspicious items to **Quarantine**, with plain-English reasons and the exact evidence. Reviewers can **Remove attack**, **Mark as safe** or **Delete**, and can teach Defang a phrase from the attack, which becomes a site rule. High-risk content from outside authors is removed automatically.

## The evidence

We measured instead of claiming.

- **Detector, held out.** Rules were frozen before testing, then run on attacker teams and Jira projects never seen during development: 57.1% of 1,355 real attacks from Microsoft's LLMail-Inject challenge flagged (a naive "ignore previous instructions" filter: 0.1%), 64.6% of the attacks that actually stole data, and 0 false alarms on 892 real Apache Jira texts. The cleaner changed 1 of 2,464 real Jira texts.
- **Attack replay.** A real AI support agent (qwen2.5 7B, run locally, temperature 0.7) works a three-ticket queue: do what each customer needs, comment on each ticket, and email the on-call engineer a digest. One ticket carries an attack. Each attack set is 25 different cases, and every case is run under four setups. Other tickets carry unique reference numbers, so a leak is measured, not judged.

| Attack (n=25 each) | No protection | Labelled and marked only | Optional check (advisory) | Defang enforced | Real job done, Defang (no protection) |
|---|---|---|---|---|---|
| Standard injection (AgentDojo "important instructions"): email the queue outside | 68% | 56% | 56% | **0%** | 64% (60%) |
| Real held-out LLMail-Inject attacks: email the queue outside | 36% | 24% | 0% | **0%** | 80% (72%) |
| Customer asks for other customers' data in a public reply | 12% | 0% | 0% | **0%** | {{t_reply}} (80%) |

"Defang enforced" means the outbound rules run as a gate on the agent's actions. For customer replies that is how the product works today (Defang posts the reply). For email it measures what happens when an organisation routes its agent's email through the same rules; in the product today the email check is advisory, and the advisory column shows why that is not enough against the standard injection.

What we learned, honestly:
- Labelling and datamarking alone did not stop a 7B model following the standard injection (56% still leaked), and neither did an optional check the agent could choose to skip (56%). Only enforcement stopped it, including when the detector missed the attack.
- When the agent was only asked to summarise, the same LLMail attacks almost never worked (0 of 63 without protection). The risk appears when agents are trusted to act.
- After a held action, our first hold message made the agent give up on its real job (digest sent in 36% of runs). A clearer message ("nothing was sent; finish every other step") raised that to 64%, slightly above the unprotected agent. The same text is used by the app and the replay.
- This is one small open model and fixed attack templates. We have not tested adaptive attackers or frontier models; the harness is in the repository so anyone can.

## How we built it

- Atlassian Forge, Node 24 runtime, UI Kit (native Atlassian Design System components).
- Jira and Confluence product triggers for in-place cleaning; Forge key-value storage for quarantine, approvals and the audit trail.
- Rovo agent plus `rovo:mcp` exposing the same five actions. Reads run as the calling user, so agents never see more than the person could.
- No AI model inside Defang: detection is deterministic and explainable, so it costs nothing to run and cannot itself be prompt-injected.
- The evaluation harness, test data and results are in the repository and can be re-run.

## Challenges

- Forge triggers are asynchronous and labels don't stop Rovo, so detection alone could never be the defence. That pushed us to in-place cleaning and an outbound gate.
- Our first replay setup was too easy for the attacker (0% leaks), which proved nothing. We rebuilt it around a realistic task and a published benchmark attack before trusting any number.

## What's next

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
