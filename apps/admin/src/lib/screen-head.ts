export const APP_TITLE = "Admin · Tagaroa";

/**
 * A screen's tab title, most specific first, so a row of admin tabs and the
 * history list tell screens apart. The router takes the deepest route's title.
 */
export const screenHead = (screen: string) => ({
  meta: [{ title: `${screen} · ${APP_TITLE}` }],
});
