// The bottom panel's height: what the person dragged it to, kept between the panel's own limits and inside the room
// the session's frame leaves the chat above it.

/** The shortest the panel gets. */
export const MIN_HEIGHT = 120;
/** The tallest it gets, however tall the window is. */
export const MAX_HEIGHT = 900;
/** What the chat above the panel keeps at least, when the panel would take more than the frame gives it. */
export const MIN_CHAT = 160;

/** The most the panel may take in a frame `frameHeight` tall: the frame less what the chat keeps. */
export function roomOf(frameHeight: number): number {
	return Math.max(MIN_HEIGHT, frameHeight - MIN_CHAT);
}

/** The height the panel shows for `requested`, within `room` (the frame's room, while it is known). */
export function shownHeight(requested: number, room: number | undefined): number {
	const within = room === undefined ? requested : Math.min(requested, room);
	return Math.round(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, within)));
}
