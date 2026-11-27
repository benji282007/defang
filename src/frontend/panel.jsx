import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Stack, Inline, Text, Lozenge, SectionMessage, Spinner, Link, Icon, useProductContext } from '@forge/react';
import { invoke } from '@forge/bridge';

const LABEL = {
  pending: ['moved', 'Needs review', true], neutralised: ['success', 'Attack removed'], deleted: ['default', 'Deleted'],
  cleaned: ['success', 'Cleaned'], released: ['default', 'Marked safe'], clean_failed: ['removed', 'Clean failed'],
};
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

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
  if (err) return <SectionMessage appearance="error" title="Defang couldn’t check this issue"><Text>{err}</Text></SectionMessage>;
  if (!d) return <Spinner label="Checking this issue" />;
  const url = consoleUrl(ctx);
  if (!d.items.length) {
    return (
      <Inline space="space.100" alignBlock="center">
        <Icon glyph="shield" label="" />
        <Text>No prompt injection found in the description or {plural(d.checked - 1, 'comment')}. Agents using Defang read outside text here as data only.</Text>
      </Inline>
    );
  }
  const waiting = d.items.filter((i) => i.status === 'pending').length;
  return (
    <Stack space="space.150">
      <Inline space="space.100" alignBlock="center">
        <Icon glyph="shield" label="" />
        <Text weight="bold">{waiting ? `${plural(waiting, 'item')} waiting for review` : `Defang acted on ${plural(d.items.length, 'item')} here`}</Text>
      </Inline>
      {d.items.map((it) => {
        const [ap, label, bold] = LABEL[it.status] || ['default', it.status];
        const what = [...(it.reasons || []).map((r) => r.label), ...(it.changes || []).map((c) => c.detail)];
        return (
          <Inline key={it.id} space="space.100" alignBlock="center" shouldWrap>
            <Lozenge appearance={ap} isBold={!!bold}>{label}</Lozenge>
            <Text>{it.kind === 'comment' ? 'Comment' : 'Description'}: {what.slice(0, 2).join(' · ')}{what.length > 2 ? ` (+${what.length - 2})` : ''}</Text>
          </Inline>
        );
      })}
      {url ? <Link href={url}>{waiting ? 'Review in Defang' : 'Open Defang'}</Link> : <Text size="small">Review in Apps, Defang.</Text>}
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><Panel /></React.StrictMode>);
