import { expect, it } from 'vitest';
import { isEmoji } from '../src/utils/emoji.js';

it('accepts exactly one emoji, with its joiners, tones and flags', () => {
  for (const one of ['✅', '💡', '👩‍💻', '👍🏽', '🇧🇷', '1️⃣', '❤️']) expect(isEmoji(one), one).toBe(true);
});

it('refuses words, several emojis, plain symbols and what is not text', () => {
  for (const one of ['', 'lightbulb', 'ok', '✅✅', '✅ ', ' ✅', '✓', '★', 'a✅', '1', '#']) expect(isEmoji(one), JSON.stringify(one)).toBe(false);
  for (const one of [undefined, null, 1, {}, ['✅']]) expect(isEmoji(one)).toBe(false);
});
