// Winter window: 1 December to 15 January. "?snow=on|off" overrides it for this tab; "?snow=auto" undoes that.
const KEY = "ab_snow";

export const isWithinWinterWindow = (date = new Date()) =>
  date.getMonth() === 11 || (date.getMonth() === 0 && date.getDate() <= 15);

export const isWinterSeason = (date = new Date(), search = window.location.search) => {
  let choice = new URLSearchParams(search).get("snow");
  try {
    if (choice === "auto") sessionStorage.removeItem(KEY);
    else if (choice === "on" || choice === "off") sessionStorage.setItem(KEY, choice);
    else choice = sessionStorage.getItem(KEY);
  } catch {
    // storage blocked: the address bar still works
  }
  if (choice === "on") return true;
  if (choice === "off") return false;
  return isWithinWinterWindow(date);
};
