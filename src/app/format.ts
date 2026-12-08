export const number = (value: number) => value.toLocaleString("en-US");

/** Rounds down so 100% only shows when everything is done. */
export const percent = (fraction: number) => `${Math.floor(fraction * 1000 + 1e-7) / 10}%`;
