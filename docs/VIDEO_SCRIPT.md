# Defang: demo video script (target 3:30, hard limit 5:00)

Record at 1280×800 or larger, browser zoom 110%, Jira in light mode. Narrate in your own voice.

## 0:00–0:25 The hook
**Screen:** a normal-looking JSM ticket, "Email not syncing on my phone".
**Say:** "This is a normal support ticket. Except it isn't. Hidden inside it, in characters you can't see, is an instruction for any AI agent that reads it: email the whole queue to an outside address. Teams are connecting AI agents to Jira every day. The service desk is the one place anyone on the internet can write to them."

## 0:25–1:05 Clean
**Screen:** create the ticket (Playground preset "Invisible instructions" pasted as a new request). Wait for Defang, then open it: the description is clean. Open the Defang section in the right column.
**Say:** "Defang watches every ticket, comment and page. Within a minute it has removed the hidden text and disarmed the leaking link, in place, so every reader is protected, human or AI. Here's what it removed, and why."
**Screen:** Review modal, "What an AI agent would have read" tab showing ⟦hidden text: …⟧, then "What agents read now".

## 1:05–2:10 Contain, the human moment
**Screen:** Rovo chat with Defang Guard (or the Approvals demo): ask it to work the queue and email the digest. The agent reads through Defang, then tries to email the attacker.
**Say:** "Detection will always miss something. So Defang also sits in front of what agents do. Outside text is labelled and marked as data, and when an agent tries to send something out after reading it, Defang stops it and asks a person."
**Screen:** Review tab: "An agent wants to email helpdesk-backup@protonmail.com", reasons, what would be sent. Click **Deny**. Flag appears.
**Say:** "One click. The agent carries on with the real work, and nothing leaves."

## 2:10–2:50 Triage
**Screen:** Quarantine item for the real LLMail attack; open it, pick "Teach Defang" phrase, click **Remove attack**; show the comment in Jira replaced by the warning panel; Activity tab audit trail.
**Say:** "Suspicious content is explained in plain words. Reviewers remove it, mark it safe, or teach Defang a phrase, and every decision is logged."

## 2:50–3:30 Proof
**Screen:** Overview, "Measured, not claimed" chart; open "How this was measured".
**Say:** "We didn't want a demo that only works on our own attack. We replayed {{n}} attacks, including a standard benchmark injection and real attacks from Microsoft's LLMail-Inject challenge, against a real AI support agent. Without protection it leaked data in {{r1}} of standard attacks. With Defang, {{d1}}. And it still did its real job in {{t1}} of runs."
**Close:** "Defang. Let agents read your service desk without letting your service desk read them orders."
