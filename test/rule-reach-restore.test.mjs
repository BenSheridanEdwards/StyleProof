import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { trackServedRules } from '../dist/capture/reach.js';

test('saved reach contains only application rules after a back/forward-cache restore', async () => {
  const client = new EventEmitter();
  const ownCss = '*{animation:none!important;transition:none!important}';
  const serialized = '* { animation: none !important; transition: none !important; }';
  const textReads = [];
  client.send = async (command, params) => {
    switch (command) {
      case 'CSS.enable':
        client.emit('CSS.styleSheetAdded', {
          header: {
            styleSheetId: 'app',
            origin: 'regular',
            frameId: 'main',
            sourceURL: 'https://example.test/app.css',
          },
        });
        client.emit('CSS.styleSheetAdded', {
          header: {
            styleSheetId: 'injected',
            origin: 'regular',
            frameId: 'main',
            isConstructed: true,
          },
        });
        return {};
      case 'CSS.getStyleSheetText':
        textReads.push(params.styleSheetId);
        return { text: { app: 'h1 { color: navy; }', injected: ownCss, restored: serialized }[params.styleSheetId] };
      case 'DOM.getDocument':
        return { root: {} };
      case 'Page.getFrameTree':
        return { frameTree: { frame: { id: 'main' } } };
      case 'CSS.stopRuleUsageTracking':
        return { ruleUsage: [] };
      default:
        return {};
    }
  };
  client.detach = async () => {};
  const tracker = await trackServedRules({
    context: () => ({ newCDPSession: async () => client }),
    evaluate: async () => ({ fingerprint: 'same document', matched: [] }),
  });
  try {
    await tracker.start();
    const ordinary = await tracker.stop([ownCss], []);
    assert.deepEqual(ordinary.sheets, ['/app.css']);
    assert.deepEqual(
      ordinary.rules.map((rule) => rule.key),
      ['h1'],
    );

    client.emit('CSS.styleSheetAdded', {
      header: {
        styleSheetId: 'restored',
        origin: 'regular',
        frameId: 'main',
        isConstructed: true,
      },
    });
    client.emit('Page.frameNavigated', { frame: { id: 'main' }, type: 'BackForwardCacheRestore' });
    await tracker.start();
    assert.deepEqual(await tracker.stop([ownCss, serialized], []), ordinary);
    assert.ok(textReads.includes('restored'), 'the restored stylesheet text was read');
  } finally {
    await tracker.dispose();
  }
});
