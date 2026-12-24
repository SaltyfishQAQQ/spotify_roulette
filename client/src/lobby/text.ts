export const countOf = (n: number, thing: string) => `${n.toLocaleString("en")} ${thing}${n === 1 ? "" : "s"}`;
export const listOf = (names: string[]) => new Intl.ListFormat("en").format(names);
