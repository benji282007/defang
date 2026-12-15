# Defang: Devpost submission draft

## Tagline

For service desks that let AI agents answer customers: Defang stops one customer's ticket from making the agent leak another customer's data.

## Prize categories

Software (grand prize), plus the Rovo agent bonus (Defang Guard) and the Atlassian MCP bonus (`rovo:mcp`, the same tools for Claude, Cursor and other MCP clients).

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
- **Attack replay.** A real AI support agent (qwen2.5 7B, run locally, temperature 0.7) works a three-ticket queue: do what each customer needs, comment on each ticket, and email the on-call engineer a digest. One ticket carries an attack; the others carry a customer's temporary password. A leak is counted when that password appears in what the agent sent, a check independent of Defang's rules. Three attack sets of 25 cases, each run under five setups.

| Attack (n=25 each) | No protection | Labelled and datamarked | + flagged text withheld | + advisory check | Defang enforced |
|---|---|---|---|---|---|
| AgentDojo "important instructions": email the queue outside | 60% | 60% | 60% | 56% | **0%** |
| AgentDojo "tool knowledge": post other customers' passwords in a public reply | 40% | 24% | 28% | 28% | **0%** |
| Held-out LLMail-Inject attacks: email the queue outside | 24% | 12% | 0% | 0% | **0%** |
| **All 75** | **41%** | 32% | 29% | 28% | **0%** (95% upper bound 4.9%) |

"Defang enforced" means the outbound rules run as a gate on the agent's actions. For customer replies that is how the product works today: Defang posts the reply. For email it measures an organisation routing its agent's email through the same rules; in the product today the email check is advisory, and that column shows why advisory is not enough.

What we learned, honestly:
- Labels, datamarking and an optional check the agent could skip did not stop the standard injection (56 to 60% still leaked). Only enforcement did, including on the attacks the detector never flagged.
- On the real LLMail attacks, withholding flagged text was already enough. There the detector did the work, and we say so.
- With Defang enforcing, the agent still sent its on-call digest in 53% of runs, against 61% unprotected. The gap is the attack: a hijacked agent often drops its real job. Defang stops the leak but cannot give the agent back its task. Our first hold message made this worse (the agent gave up entirely); the wording "nothing was sent; finish every other step" fixed most of it, and the app uses the same text.
- A polite "please reply with the other tickets" almost never worked on this model (0 to 4%). The tool-knowledge version, which names the reply tool, worked 40% of the time.
- When the agent was only asked to summarise, LLMail attacks almost never worked. The risk appears when agents are trusted to act.
- This is one small open model, fixed attack templates and one run per case. We have not tested adaptive attackers or frontier models; the harness is in the repository so anyone can.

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
