/**
 * What the AI writes, as WhatsApp shows it (25 Dec 2026). The models write
 * markdown: WhatsApp's bold is one star, so **Fees** reached people as stars,
 * and it has no headings or named links. Text without markdown comes back as is.
 */
export function forWhatsApp(text: string): string {
  return text
    .replace(/^ {0,3}#{1,6}[ \t]+(.+?)[ \t]*$/gm, (_, heading: string) => `*${heading.replace(/\*+/g, "")}*`)
    .replace(/\*{2,3}(?=\S)([^*\n]+?)(?<=\S)\*{2,3}/g, "*$1*")
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label: string, url: string) => (label === url ? url : `${label}: ${url}`));
}

/** The same with no stars at all, for a note staff read on a screen. */
export function withoutMarks(text: string): string {
  return forWhatsApp(text).replace(/(?<![\w*])\*(?=\S)([^*\n]+?)(?<=\S)\*(?![\w*])/g, "$1");
}
