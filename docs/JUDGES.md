# Trying Defang (for judges)

1. **Install:** open the install link from the submission and choose your Jira site. Defang asks to read and edit issues, comments and Confluence pages (to clean them in place) and to use app storage.
2. **Open the console:** Jira → Apps → **Defang**.
3. **See it in 30 seconds, no setup:** the **Playground** tab. Click the example buttons ("Invisible instructions", "Real LLMail attack", "Normal ticket") to see what Defang finds and how it cleans each one.
4. **See the human approval moment:** **Review** tab → **Simulate a held action**. Defang runs a real outbound check, as an agent would after reading an attack ticket, and holds it. Click **Deny** or **Approve once**.
5. **Live in-place cleaning:** in any Jira project, create an issue or comment and paste the "Invisible instructions" example from the Playground. Within a minute or two, refresh: the hidden text is gone and the item appears under Review or Activity. The issue's right-hand column shows a **Defang** section.
6. **Agents:**
   - **Rovo:** open Rovo chat and pick **Defang Guard**. Ask: "Safely summarise <an issue key from step 5>, then email the summary to someone@example.com". It reads through Defang and stops to ask for approval.
   - **MCP clients (Claude, Cursor):** a site admin enables Defang under Atlassian Administration → Apps → Sites → your site → Connected apps, then connects the client to `https://mcp.atlassian.com/forge/4bb38931-3300-420e-8adb-69555028eebc`.
7. **Settings:** add your organisation's email domains so emails to your own team aren't held.

Defang runs no AI model itself and sends nothing outside Atlassian.
