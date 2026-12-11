import { ar } from "./ar.js";
import { en } from "./en.js";

export const dictionaries = { ar, en };

function lookup(dict, key) {
  return key.split(".").reduce((acc, part) => (acc && acc[part] !== undefined ? acc[part] : undefined), dict);
}

export function translate(locale, key) {
  const activeDict = dictionaries[locale] || dictionaries.ar;
  const value = lookup(activeDict, key);
  if (value !== undefined) {
    return value;
  }
  const fallback = lookup(dictionaries.en, key);
  if (fallback !== undefined) {
    return fallback;
  }
  return key;
}
