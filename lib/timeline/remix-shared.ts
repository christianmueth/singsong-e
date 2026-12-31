/** What the studio and the server both need to know about a remix (no server code here). */
export type RemixKind = "remix" | "sound";
export type Closeness = "close" | "balanced" | "loose";

export const REMIX_MIN_SECONDS = 10;
/** Longest clip a remix takes (seconds): GPU time grows with length. */
export const REMIX_MAX_SECONDS = 360;
