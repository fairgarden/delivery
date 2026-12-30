/** Why nothing came of a form that is still there, with all that was filled in. The last three are the browser's to say, as there was no answer. Free of imports: the browser has this too. */
export type Unsent = 'signed-out' | 'someone-else' | 'outdated' | 'not-sent' | 'failed'

/** Sent along by a form that can stay as it is while it is answered, which one without JavaScript can't. */
export const STAYS = 'stays'
