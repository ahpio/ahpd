/** One emoji: a single character a reader sees as one glyph, with its joiners, skin tones and variation selectors. */
const ONE = /^(?:\p{Regional_Indicator}{2}|[0-9#*]️?⃣|\p{Extended_Pictographic}(?:️|\p{Emoji_Modifier})?(?:‍\p{Extended_Pictographic}(?:️|\p{Emoji_Modifier})?)*)$/u;

/** Whether a value is exactly one emoji, such as `✅`, `👩‍💻` or `🇧🇷`. Words, several emojis and plain symbols are not. */
export const isEmoji = (value: unknown): value is string => typeof value === 'string' && ONE.test(value);

/** Refuse a member that is set and is not one emoji. */
export const checkEmoji = (held: Record<string, unknown>, member: string, where: string): void => {
  if (held[member] !== undefined && !isEmoji(held[member])) throw new Error(`${where}: ${member} must be one emoji, such as ✅, or absent`);
};
