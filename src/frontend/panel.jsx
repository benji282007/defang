import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Stack, Inline, Text, Lozenge, SectionMessage, Spinner, Link, Icon, useProductContext } from '@forge/react';
import { invoke } from '@forge/bridge';

const LABEL = {
  pending: ['inprogress', 'Needs review', true], neutralised: ['success', 'Replaced with warning'], deleted: ['default', 'Deleted'],
  cleaned: ['success', 'Cleaned'], released: ['default', 'Marked as safe'], clean_failed: ['removed', 'Clean failed'],
};
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const severity = (s) => (s >= 12 ? ['removed', 'Clear attack'] : s >= 6 ? ['removed', 'Likely attack'] : s >= 3 ? ['moved', 'Possible attack'] : null);

// The console lives at /jira/apps/<appId>/<environmentId>; both are in this panel's localId.
function consoleUrl(ctx) {
  const m = /extension\/([0-9a-f-]{36})\/([0-9a-f-]{36})\//.exec(ctx?.localId || '');
  return m ? `/jira/apps/${m[1]}/${m[2]}` : null;
}

function Panel() {
  const ctx = useProductContext();
  const key = ctx?.extension?.issue?.key;
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => { if (key) invoke('issueStatus', { issueKey: key }).then(setD).catch((e) => setErr(e.message || String(e))); }, [key]);
  if (err) return <SectionMessage appearance="error" title="Defang couldn’t check this issue"><Text>Try reloading the issue. If it keeps failing, a Jira admin can check Defang’s logs.</Text><Text size="small" color="color.text.subtle">{err}</Text></SectionMessage>;
  if (!key) return <Text>Open an issue to see Defang’s check.</Text>;
  if (!d) return <Spinner label="Checking this issue" />;
  const url = consoleUrl(ctx);
  if (!d.heldReplies) return <Content d={d} url={url} />;
  return (
    <Stack space="space.200">
      <SectionMessage appearance="warning" title={d.heldReplies === 1 ? 'A reply to this customer is held' : `${d.heldReplies} replies to this customer are held`}>
        <Text>An AI agent wrote it, and Defang stopped it before it was sent. Someone needs to fix and send it, or answer the customer directly.</Text>
        {url ? <Link href={url}>Open Review in Defang</Link> : <Text size="small">Open Defang from the Apps menu, then Review.</Text>}
      </SectionMessage>
      <Content d={d} url={url} />
    </Stack>
  );
}

function Content({ d, url }) {
  if (!d.items.length && !d.seen) {
    return (
      <Stack space="space.050">
        <Inline space="space.100" alignBlock="center"><Lozenge>Not checked yet</Lozenge></Inline>
        <Text size="small" color="color.text.subtle">Defang checks issues when they’re created, edited or commented on. Agents using Defang still check this one when they read it.</Text>
      </Stack>
    );
  }
  if (!d.items.length) {
    return (
      <Stack space="space.050">
        <Inline space="space.100" alignBlock="center"><Lozenge appearance="success">Clean</Lozenge><Text size="small">No hidden instructions found</Text></Inline>
        <Text size="small" color="color.text.subtle">Checked the description and {plural(Math.max(0, d.checked - 1), 'comment')}. Agents using Defang read text written by customers here as data only.</Text>
      </Stack>
    );
  }
  const waiting = d.items.filter((i) => i.status === 'pending').length;
  return (
    <Stack space="space.150">
      <Inline space="space.100" alignBlock="center">
        <Icon glyph="warning" label="" />
        <Text weight="bold">{waiting ? `${plural(waiting, 'item')} waiting for review` : `Defang acted on ${plural(d.items.length, 'item')} here`}</Text>
      </Inline>
      {d.items.map((it) => {
        const [ap, label, bold] = LABEL[it.status] || ['default', 'Unknown'];
        const sev = severity(it.score || 0);
        const what = [...(it.reasons || []).map((r) => r.label), ...(it.changes || []).map((c) => c.detail)];
        return (
          <Stack key={it.id} space="space.050">
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <Lozenge appearance={ap} isBold={!!bold}>{label}</Lozenge>
              {sev ? <Lozenge appearance={sev[0]}>{sev[1]}</Lozenge> : null}
              <Text size="small" weight="medium">{{ comment: 'Comment', reply: 'Reply hidden from customer', description: 'Description' }[it.kind] || it.kind}</Text>
            </Inline>
            {what.slice(0, 3).map((w, i) => <Text key={i} size="small">{w}</Text>)}
            {what.length > 3 ? <Text size="small" color="color.text.subtle">and {what.length - 3} more</Text> : null}
          </Stack>
        );
      })}
      {url ? <Link href={url}>{waiting ? 'Review in Defang' : 'Open Defang'}</Link> : <Text size="small">Open Defang from the Apps menu to review.</Text>}
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><Panel /></React.StrictMode>);
