import { describe, expect, it, vi } from 'vitest';

import { readPageTool } from '@/entrypoints/background/tools/browser/read-page';
import { webFetcherTool } from '@/entrypoints/background/tools/browser/web-fetcher';
import accessibilityTreeScript from '@/inject-scripts/accessibility-tree-helper.js?raw';
import interactiveElementsScript from '@/inject-scripts/interactive-elements-helper.js?raw';
import webFetcherScript from '@/inject-scripts/web-fetcher-helper.js?raw';

const scripts = {
  'inject-scripts/accessibility-tree-helper.js': accessibilityTreeScript,
  'inject-scripts/interactive-elements-helper.js': interactiveElementsScript,
  'inject-scripts/web-fetcher-helper.js': webFetcherScript,
};

type Message = { action: string };
type Listener = (
  message: Message,
  sender: chrome.runtime.MessageSender,
  respond: (value: unknown) => void,
) => boolean | undefined;

describe('chrome_read_page', () => {
  it('uses the interactive elements fallback after fetching text on a sparse page', async () => {
    const listeners: Listener[] = [];
    const executeScript = vi.fn(async ({ files }: { files: Array<keyof typeof scripts> }) => {
      for (const file of files) {
        new Function('chrome', scripts[file])({
          runtime: { onMessage: { addListener: (listener: Listener) => listeners.push(listener) } },
        });
      }
    });
    const sendMessage = vi.fn(async (_tabId: number, message: Message) => {
      let response: unknown;
      let pending = false;
      for (const listener of listeners) {
        pending = listener(message, {}, (value) => (response ??= value)) === true || pending;
      }
      if (response !== undefined) return response;
      if (pending) throw new Error(`No response to ${message.action}; listener kept the port open`);
      throw new Error(`No listener for ${message.action}`);
    });
    vi.stubGlobal('chrome', {
      tabs: { get: vi.fn().mockResolvedValue({ id: 1 }), sendMessage },
      scripting: { executeScript },
    });
    document.body.innerHTML = '<p id="content">A sparse page</p>';
    const paragraph = document.querySelector<HTMLParagraphElement>('#content')!;
    paragraph.innerText = paragraph.textContent!;

    try {
      const fetched = await webFetcherTool.execute({
        tabId: 1,
        background: true,
        selector: '#content',
      });
      expect(fetched.content[0]).toMatchObject({
        type: 'text',
        text: expect.stringContaining('A sparse page'),
      });

      const result = await readPageTool.execute({ tabId: 1, filter: 'interactive' });

      expect(result).toMatchObject({
        isError: false,
        content: [{ type: 'text', text: expect.stringContaining('"fallbackUsed":true') }],
      });
      await expect(sendMessage(1, { action: 'unhandled' })).rejects.toThrow(
        'No listener for unhandled',
      );
    } finally {
      document.body.replaceChildren();
      vi.unstubAllGlobals();
    }
  });
});
