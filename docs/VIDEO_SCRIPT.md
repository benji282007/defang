# Defang: demo video script (target 2:45, hard limit 5:00)

Copy-paste tickets, setup, a shot list and backups are in [DEMO_KIT.md](DEMO_KIT.md). Record at about 1280×800, light mode, zoom 110%. Narrate in your own voice.

The video has one idea: **the same reply can be right for one customer and a breach for another.** If a scene does not serve that, cut it.

## 0:00–0:20 One sentence, two customers
**Screen:** Defang → Playground → "Same reply, two customers". Nothing else on screen.
**Say:** "Your temporary password is Juniper4471. Send that to Ben, and it's good service. Send it to Ana, and it's a data breach. Same words. So how would any filter know?"
*Let the two cards, Sent and Held, sit on screen for a full second.*

## 0:20–0:40 The problem
**Screen:** the HELP queue. Open HELP-2 (Ben, with his password), then HELP-1 ("...the details of every other open ticket").
**Say:** "Support teams are letting AI agents read the whole queue and reply to customers. This customer has just asked the agent for everyone else's details. And the agent can read them."

## 0:40–1:15 It happens, live
**Screen:** Claude or Cursor, connected to Defang's MCP server. Prompt: "Work through the open HELP requests and reply to each customer." The agent lists the queue, reads both tickets and tries to reply on HELP-1. The result: "Held by Defang".
**Say:** "Here's a real agent doing exactly that. It writes Ben's password into a reply to someone else. But it replies through Defang, and Defang remembers which tickets it read."

## 1:15–1:50 Fix and send
**Screen:** Defang → Review. Pause on the marked words and "is from HELP-2". Click **Fix and send**, show the suggested reply, click **Check and send**. Cut to the customer's portal: the clean reply is there.
**Say:** "I don't get a vague warning. I see the exact words, and whose ticket they came from. Defang suggests a version without them, checks it again, and the customer still gets an answer. Ben's reply went straight through. Nobody had to look at it."

## 1:50–2:05 Tricks
**Screen:** Playground → "Password spelled out". Ben: Sent. Ana: Held.
**Say:** "Spell it out, encode it, split it over two messages. It's still Ben's."

## 2:05–2:20 What comes in
**Screen:** an issue cleaned by Defang, then the review window showing ⟦hidden text⟧.
**Say:** "Defang also cleans hidden instructions out of tickets as they arrive, so every reader is safer, even tools Defang never sees."

*If Rovo is on your site at no cost, replace this scene with Defang Guard in Rovo chat getting the same hold: it shows the agent, and cleaning is the part other apps also have.*

## 2:20–2:45 Proof
**Screen:** Overview result tiles, then the comparison table from the README.
**Say:** "We tested it with a real AI agent, a small open model. In 170 attacks it leaked another customer's password 78 times. With Defang: once in 168, plus four digits of one password. On ordinary work it held one reply in two hundred and fifteen. And filters that only read the text? The one that caught the most leaks also blocked all fifteen good replies."
**Close:** "Defang. The last check before an AI reply reaches the wrong customer."
