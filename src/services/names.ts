/** A name safe to show to other people: letters, digits and a little punctuation, 14 at most */
export const cleanName = (s: unknown): string => (typeof s === "string" ? s : "").replace(/[^\p{L}\p{N} .'-]/gu, "").replace(/\s+/g, " ").trim().slice(0, 14);
