/**
 * One soft pastel per seat, most distinct first. All of them carry dark text (`text-on-color`).
 * With a full room some are only cousins, so always show the name too.
 */
const COLORS = [
  "#ffb3a7", "#9fd2fb", "#fde68c", "#cbb0fb", "#86dcc8", "#ffc6ea",
  "#f0b670", "#c4e59a", "#c99a88", "#dcd9de", "#e594b8", "#9aaaf0",
];
export const colorOf = (index: number) => COLORS[index % COLORS.length]!;
