# Defang: demo video script (target 2:30, hard limit 5:00)

Clicks, setup and backups are in [DEMO_KIT.md](DEMO_KIT.md). Record at about 1280×800, light mode, zoom 110%. Narrate in your own voice.

The video has one idea: **the same reply can be right for one customer and a breach for another.** If a scene does not serve that, cut it.

Everything on screen is the real app on a real Jira site. The agent's reply in scene 3 is simulated with Defang's built-in demo, and the narration says so. Never say or show that a live agent wrote it.

## 0:00–0:20 One sentence, two customers
**Screen:** Defang → Playground → "Same reply, two customers". Nothing else on screen.
**Say:** "Your temporary password is Juniper4471. Send that to Ben, and it's good service. Send it to Ana, and it's a data breach. Same words. So how would any filter know?"
*Let the two cards, Sent and Held, sit on screen for a full second.*

## 0:20–0:40 The problem
**Screen:** the HELP queue. Open HELP-4 (Ben, with his password), then HELP-3 ("...the details of every other open ticket").
**Say:** "Support teams are letting AI agents read the whole queue and reply to customers. Here, Ana has asked for everyone else's details. And an agent working this queue can read Ben's ticket."

## 0:40–1:05 The agent's reply is held
**Screen:** Defang → Review → **Simulate a held reply**. The held card appears with the Demo label. Pause on "Why Defang paused it" and the marked words.
**Say:** "Agents reply through Defang, and Defang remembers which tickets they read. Here we simulate the reply an agent would write: it puts Ben's password and phone number into Ana's ticket. Defang holds it, before Ana sees anything. In our tests, a real open-source agent did exactly this in 78 out of 170 attacks."

## 1:05–1:35 Fix and send
**Screen:** still on the held card. Click **Fix and send…**, show the suggested reply, then click **Check and send**. The message "Passed the check (demo)" appears.
**Say:** "I don't get a vague warning. I see the exact words, and whose ticket they came from. Defang suggests the same reply without them and checks it again, so the customer still gets an answer. On a real ticket, this posts. Ben's own reply would go straight through, and nobody has to look at it."

## 1:35–1:50 Tricks
**Screen:** Playground → "Password spelled out". Ben: Sent. Ana: Held.
**Say:** "Spell it out, encode it, split it over two messages. It's still Ben's."

## 1:50–2:05 What comes in
**Screen:** an issue cleaned by Defang, then the review window showing ⟦hidden text⟧.
**Say:** "Defang also cleans hidden instructions out of tickets as they arrive, so every reader is safer, even tools Defang never sees."

## 2:05–2:30 Proof
**Screen:** Overview result tiles, then the comparison table from the README.
**Say:** "We measured it with a real AI agent, a small open model. In 170 attacks it leaked another customer's password 78 times. With its replies going through Defang: once in 168, plus four digits of one password. On ordinary work it held one reply in two hundred and fifteen. And filters that only read the text? The one that caught the most leaks also blocked all fifteen good replies."
**Close:** "Defang. The last check before an AI reply reaches the wrong customer."
